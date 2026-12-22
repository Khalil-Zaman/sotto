import { useEffect, useRef, useState } from 'react'
import type { RoomView } from '../../messaging/view'
import type { RoomEngine } from '../../messaging/engine'
import { challenge, limited, maxBytes, sendMedia } from '../../messaging/media'
import { formats, type Mode, type Format } from '../../protocol/schema'
import { wordClue, words } from '../../messaging/drawing'
import { Button } from './common'
import { EmojiPicker } from './EmojiPicker'

export const modeName = {
  once: 'One look', ten: '10 seconds', day: '24 hours', keep: 'Kept in chat', story: 'Story',
  draw: 'Draw & Guess', caption: 'Caption This', hunt: 'Photo Hunt',
}
const colors = ['#132634', '#ffffff', '#ef476f', '#ffc43d', '#0d9488', '#6565ed']
const filters = ['none', 'grayscale(1)', 'sepia(.6)', 'saturate(1.8)']
const prompts = ['A splash of red', 'Something tiny', 'A reflection', 'Your favourite corner', 'A surprising shadow', 'Something round', 'The view from here']
export const dailyPrompt = () => prompts[Math.floor(Date.now() / 86400000) % prompts.length]!

const explain = {
  once: 'Can be opened once, then it’s gone.', ten: 'Can be opened once, for 10 seconds.', day: 'Disappears after 24 hours.',
  keep: 'Stays in the chat like a normal photo.', story: 'Everyone can watch it in Snaps for 24 hours.',
}

function Choices({ label, value, options, pick }: {
  label: string; value: string; options: (readonly [string, string])[]; pick: (value: string) => void
}) {
  return <div>
    <p className="mb-1.5 font-semibold">{label}</p>
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {options.map(([v, text]) => <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => pick(v)}
        className="min-h-10 rounded-full border border-slate-400/50 px-3.5 font-medium aria-checked:border-brand-700 aria-checked:bg-brand-700 aria-checked:text-white">{text}</button>)}
    </div>
  </div>
}

const threeWords = () => {
  const left = [...words]
  return Array.from({ length: 3 }, () => left.splice(Math.floor(Math.random() * left.length), 1)[0]!)
}

export function Studio({ engine, initial, replyTo, sent, room, recipient }: {
  room: RoomView; recipient?: string; engine: RoomEngine; initial: Mode; replyTo?: string; sent: (id: string, mode: Mode) => void
}) {
  const [to, setTo] = useState(recipient ?? '')
  const entry = room.snaps.some(s => s.id === replyTo && s.mode === 'hunt')
  const [mode, setMode] = useState<Mode>(recipient && initial === 'keep' ? 'day' : initial)
  const [caption, setCaption] = useState(initial === 'hunt' ? dailyPrompt() : '')
  const draw = initial === 'draw'
  const [choices, setChoices] = useState(threeWords)
  const [word, setWord] = useState('')
  const [inked, setInked] = useState(false)
  const [color, setColor] = useState(colors[0]!)
  const [stamp, setStamp] = useState('')
  const [stickers, setStickers] = useState(false)
  const [filter, setFilter] = useState(0)
  const [ready, setReady] = useState(initial === 'draw' || initial === 'hunt')
  const [error, setError] = useState('')
  const [progress, setProgress] = useState<number | null>(null)
  const [seconds, setSeconds] = useState(0)
  const [recording, setRecording] = useState(false)
  const [pending, setPending] = useState(false)
  const [clip, setClip] = useState<Blob>()
  const canvas = useRef<HTMLCanvasElement>(null)
  const original = useRef<ImageBitmap | null>(null)
  const drawing = useRef(false)
  const recorder = useRef<MediaRecorder | null>(null)
  const preview = useRef<HTMLVideoElement>(null)
  const alive = useRef(true)
  const busy = recording || pending || progress !== null
  const game = challenge(initial)
  const others = room.members.filter(m => !m.isSelf)

  function repaint(f: number) {
    const el = canvas.current!
    const ctx = el.getContext('2d')!
    const photo = original.current
    el.width = photo ? Math.max(1, Math.round(photo.width * Math.min(1, 1080 / Math.max(photo.width, photo.height)))) : 840
    el.height = photo ? Math.max(1, Math.round(el.width / photo.width * photo.height)) : 630
    setInked(false)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, el.width, el.height)
    if (photo) {
      ctx.filter = filters[f]!
      ctx.drawImage(photo, 0, 0, el.width, el.height)
      ctx.filter = 'none'
    }
    setFilter(f)
  }
  useEffect(() => {
    alive.current = true
    repaint(0)
    return () => {
      alive.current = false
      original.current?.close()
      const r = recorder.current
      if (r?.state === 'recording') r.stop()
      r?.stream.getTracks().forEach(track => track.stop())
    }
  }, [])

  const choose = async (file?: File) => {
    if (!file) return
    setError('')
    setPending(true)
    try {
      if (file.size > 20_000_000 || !/^image\/(jpeg|png|webp|avif|heic|heif)$/i.test(file.type)) throw Error()
      const image = await createImageBitmap(file)
      if (!alive.current) { image.close(); return }
      original.current?.close()
      original.current = image
      setClip(undefined)
      repaint(0)
      setReady(true)
    } catch { setError('Choose a supported photo up to 20 MB.') }
    finally { setPending(false) }
  }

  async function record(video: boolean) {
    setPending(true)
    setError('')
    let stream: MediaStream | undefined
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: true, video: video ? { width: 480, height: 360, frameRate: 18 } : false,
      })
      if (!alive.current) { stream.getTracks().forEach(t => t.stop()); return }
      const mimeType = formats.find(f => f.startsWith(video ? 'video/' : 'audio/') && MediaRecorder.isTypeSupported(f))
      if (!mimeType) throw Error()
      const r = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 450000, audioBitsPerSecond: 48000 })
      recorder.current = r
      const chunks: Blob[] = []
      r.ondataavailable = e => chunks.push(e.data)
      r.onstop = () => {
        clearTimeout(timer)
        clearInterval(clock)
        r.stream.getTracks().forEach(t => t.stop())
        if (!alive.current) return
        if (preview.current) preview.current.srcObject = null
        setRecording(false)
        const blob = new Blob(chunks, { type: mimeType })
        if (!blob.size || blob.size > maxBytes) setError('Try recording a shorter clip.')
        else { setClip(blob); setReady(true) }
      }
      if (video && preview.current) preview.current.srcObject = stream
      r.start()
      const start = Date.now()
      setSeconds(0)
      const clock = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 250)
      const timer = setTimeout(() => { if (r.state === 'recording') r.stop() }, video ? 10000 : 30000)
      setRecording(true)
    } catch {
      stream?.getTracks().forEach(t => t.stop())
      setError('Recording unavailable. Check permissions or choose a photo.')
    } finally { setPending(false) }
  }

  const ink = (e: React.PointerEvent<HTMLCanvasElement>, start: boolean) => {
    if (!start && !drawing.current) return
    const el = e.currentTarget
    const rect = el.getBoundingClientRect()
    const x = (e.clientX - rect.left) * el.width / rect.width
    const y = (e.clientY - rect.top) * el.height / rect.height
    const ctx = el.getContext('2d')!
    if (start) setInked(true)
    if (start && stamp) {
      ctx.font = (el.width * .14) + 'px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(stamp, x, y)
      setStamp('')
      return
    }
    if (start) {
      el.setPointerCapture(e.pointerId)
      drawing.current = true
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.strokeStyle = color
      ctx.lineWidth = Math.max(2, el.width / 100)
      ctx.lineCap = ctx.lineJoin = 'round'
    }
    ctx.lineTo(x + .01, y)
    ctx.stroke()
  }

  const send = async () => {
    if (busy) return
    setError('')
    setProgress(0)
    try {
      const photo = (quality: number) => new Promise<Blob>((resolve, reject) =>
        canvas.current!.toBlob(b => b ? resolve(b) : reject(Error('Could not prepare photo.')), 'image/jpeg', quality))
      let blob = clip ?? await photo(.76)
      if (!clip && blob.size > maxBytes - 1024) blob = await photo(.5)
      const event = await sendMedia(engine, new Uint8Array(await blob.arrayBuffer()), {
        mime: blob.type as Format, mode, caption: draw ? wordClue(word) : caption.trim(), replyTo, to: to || undefined,
      }, setProgress)
      if (alive.current) sent(event.id, mode)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send. Please retry.')
      setProgress(null)
    }
  }
  return (
    <div className="space-y-3 text-sm">
      {draw && !word && <>
        <p>Pick a word to draw. Everyone else guesses it.</p>
        {choices.map(w => <Button key={w} variant="secondary" className="w-full" onClick={() => setWord(w)}>{w}</Button>)}
        <button className="py-2 font-semibold text-brand-700 dark:text-brand-100" onClick={() => setChoices(threeWords())}>Different words</button>
      </>}
      {draw && word && <p className="text-center text-lg">Draw <b>{word}</b></p>}
      <div className={draw && !word ? 'hidden' : 'space-y-3'}>
      {!draw && !recording && <div className="grid grid-cols-2 gap-2">
        {['Take photo', 'Choose photo'].map((label, i) => <label key={label} className={ready && !game ? 'studio-button' : 'studio-button studio-big'}>
          {!(ready && !game) && <span aria-hidden className="text-3xl">{['📷', '🖼️'][i]}</span>}
          {ready && !game ? ['Retake', 'Choose another'][i] : label}<input type="file" aria-label={label} accept="image/*" capture={i ? undefined : 'environment'} disabled={busy}
            className="sr-only" onChange={e => { void choose(e.target.files?.[0]); e.target.value = '' }} />
        </label>)}
        {!game && !entry && !ready && <>
          <button className="studio-button" disabled={busy} onClick={() => void record(true)}>🎥 Record video</button>
          <button className="studio-button" disabled={busy} onClick={() => void record(false)}>🎙️ Voice note</button>
        </>}
      </div>}
      <video ref={preview} muted autoPlay playsInline className={recording && preview.current?.srcObject ? 'w-full rounded-xl' : 'hidden'} />
      {recording && <p role="timer">Recording · {seconds}s</p>}
      {recording && <Button variant="danger" className="w-full" onClick={() => recorder.current?.stop()}>Stop recording</Button>}
      {clip && !recording && <Clip blob={clip} />}
      <canvas ref={canvas} aria-label="Drawing canvas" className={ready && !clip && !recording ? `mx-auto block ${game ? 'max-h-[58dvh]' : 'max-h-[38dvh]'} max-w-full touch-none rounded-xl border border-slate-300 bg-white` : 'hidden'}
        onPointerDown={e => ink(e, true)} onPointerMove={e => ink(e, false)}
        onLostPointerCapture={() => { drawing.current = false }} />
      {!clip && ready && !recording && <>
        <div className="flex items-center justify-between gap-1">
          {colors.map(c => <button key={c} aria-label={'Ink ' + c} aria-pressed={color === c && !stamp}
            className="size-7 rounded-full border border-slate-300 aria-pressed:ring-2 aria-pressed:ring-brand-500 aria-pressed:ring-offset-2"
            style={{ background: c }} onClick={() => { setColor(c); setStamp('') }} />)}
          <button className="p-2 font-semibold" onClick={() => repaint(filter)}>Clear</button>
        </div>
        {!draw && <div className="flex items-center justify-between">
          {['😆','❤️','✨','🔥','👀'].map(x => <button key={x} aria-pressed={stamp === x} className="rounded p-1 text-xl aria-pressed:bg-teal-200" onClick={() => setStamp(x)}>{x}</button>)}
          <button aria-label="More stickers" aria-expanded={stickers} className="rounded p-1 text-xl" onClick={() => setStickers(!stickers)}>＋</button>
          {original.current && !inked && <button className="p-2 font-semibold" onClick={() => repaint((filter + 1) % filters.length)}>Filter</button>}
        </div>}
        {stickers && <EmojiPicker className="h-44" pick={x => { setStamp(x); setStickers(false) }} />}
        <p className="text-xs">{draw ? 'No letters or numbers!' : stamp ? `Tap the picture to place ${stamp}` : 'Draw with your finger, or pick a sticker.'}</p>
      </>}
      {ready && !recording && <>
      {!draw && <input aria-label="Caption" placeholder={initial === 'hunt' ? 'What should everyone find?' : 'Add a caption'} className="room-input"
        value={caption} maxLength={240} onChange={e => setCaption(e.target.value)} />}
      {!game && !entry && <>
        {others.length > 1 && mode !== 'story' && !recipient && <Choices label="Who can see it" value={to} pick={v => {
          setTo(v)
          if (v && mode === 'keep') setMode('day')
        }} options={[['', 'Everyone'], ...others.map(m => [m.pub, m.name + (m.nameClash ? ' · ' + m.pub.slice(0, 4) : '')] as const)]} />}
        <Choices label="How long" value={mode} pick={v => setMode(v as Mode)}
          options={[['once', 'One look'], ['ten', '10 seconds'], ['day', '24 hours'], ...(to ? [] : [['keep', 'Keep in chat'], ['story', 'Story']] as const)]} />
      </>}
      {!game && <p className="text-xs text-slate-600 dark:text-slate-300">{entry ? 'Everyone in the chat can see it.' : explain[mode as keyof typeof explain]}
        {to && ' Others can tell you sent something, but can’t open it.'}{limited(mode) && ' Screenshots are still possible.'}</p>}
      </>}
      {error && <p role="alert" className="text-rose-600">{error}</p>}
      {(ready || progress !== null) && !recording && <Button className="w-full" disabled={busy || !ready || (draw && !inked) || (initial === 'hunt' && !caption.trim())} onClick={() => void send()}>
        {progress !== null ? 'Sending ' + progress + '%' : draw ? 'Send drawing' : game ? 'Start challenge' : mode === 'story' ? 'Add to story' : to ? 'Send to ' + (room.members.find(m => m.pub === to)?.name ?? 'them') : 'Send to everyone'}
      </Button>}
      </div>
    </div>
  )
}

export function Clip({ blob }: { blob: Blob }) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    const url = URL.createObjectURL(blob)
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [blob])
  if (!src) return null
  if (blob.type === 'image/jpeg') return <img className="mx-auto max-h-[52dvh] rounded-xl" alt="Room photo" src={src} />
  return blob.type.startsWith('audio') ? <audio controls className="w-full" src={src} /> :
    <video controls playsInline className="max-h-[48dvh] w-full rounded-xl" src={src} />
}
