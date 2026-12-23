import { useEffect, useRef, useState } from 'react'
import type { RoomView } from '../../messaging/view'
import type { RoomEngine } from '../../messaging/engine'
import { challenge, maxBytes, sendMedia } from '../../messaging/media'
import { formats, type Mode, type Format } from '../../protocol/schema'
import { wordClue, words } from '../../messaging/drawing'
import { Button } from './common'
import { EmojiPicker } from './EmojiPicker'
import { EraserIcon, UndoIcon } from './icons'

export const modeName = {
  once: 'View once', ten: '10 seconds', day: '24 hours', keep: 'Kept in chat', story: 'Story',
  draw: 'Draw & Guess', caption: 'Caption This', hunt: 'Photo Hunt',
}
const colors = ['#132634', '#ffffff', '#ef476f', '#ffc43d', '#0d9488', '#6565ed']
const filters = ['none', 'grayscale(1)', 'sepia(.6)', 'saturate(1.8)']
const prompts = ['A splash of red', 'Something tiny', 'A reflection', 'Your favourite corner', 'A surprising shadow', 'Something round', 'The view from here']
export const dailyPrompt = () => prompts[Math.floor(Date.now() / 86400000) % prompts.length]!

/** One thing done to the picture, so it can be taken back. */
type Mark = { points: [number, number][]; color?: string } | { stamp: string; at: [number, number] } | 'clear'
const inkLeft = (marks: Mark[]) => marks.slice(marks.lastIndexOf('clear') + 1).some(m => m !== 'clear' && ('stamp' in m || m.color))

/** Draws a mark, or only what a line gained since its point number `from`. A line without a colour rubs out. */
function paint(ctx: CanvasRenderingContext2D, m: Mark, from = 0) {
  const { width, height } = ctx.canvas
  if (m === 'clear') return ctx.clearRect(0, 0, width, height)
  if ('stamp' in m) {
    ctx.font = (width * .14) + 'px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = '#000000'
    return ctx.fillText(m.stamp, ...m.at)
  }
  ctx.globalCompositeOperation = m.color ? 'source-over' : 'destination-out'
  ctx.strokeStyle = m.color ?? '#000000'
  ctx.lineWidth = m.color ? Math.max(2, width / 100) : width / 16
  ctx.lineCap = ctx.lineJoin = 'round'
  // Piece by piece, as it was drawn, so it looks the same when drawn again.
  for (let i = from; i < m.points.length; i++) {
    const [[x, y], [toX, toY]] = [m.points[Math.max(0, i - 1)]!, m.points[i]!]
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(toX + .01, toY)
    ctx.stroke()
  }
  ctx.globalCompositeOperation = 'source-over'
}

const threeWords = () => {
  const left = [...words]
  return Array.from({ length: 3 }, () => left.splice(Math.floor(Math.random() * left.length), 1)[0]!)
}

export function Studio({ engine, initial, replyTo, sent, room, recipient, editing }: {
  room: RoomView; recipient?: string; editing?: (on: boolean) => void; engine: RoomEngine; initial: Mode; replyTo?: string; sent: (id: string, mode: Mode) => void
}) {
  const [to, setTo] = useState(recipient ?? '')
  const entry = room.snaps.some(s => s.id === replyTo && s.mode === 'hunt')
  const [mode, setMode] = useState<Mode>(recipient && initial === 'keep' ? 'day' : initial)
  const [caption, setCaption] = useState(initial === 'hunt' ? dailyPrompt() : '')
  const draw = initial === 'draw'
  const hunt = initial === 'hunt'
  const [photo, setPhoto] = useState(false)
  const [choices, setChoices] = useState(threeWords)
  const [word, setWord] = useState('')
  const [marks, setMarks] = useState<Mark[]>([])
  const inked = inkLeft(marks)
  const [erasing, setErasing] = useState(false)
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
  // The picture without ink, and the ink on its own, so rubbing out never touches the photo.
  const base = useRef<HTMLCanvasElement>(null)
  const layer = useRef<HTMLCanvasElement>(null)
  const line = useRef<Extract<Mark, { points: unknown }>>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const preview = useRef<HTMLVideoElement>(null)
  const alive = useRef(true)
  const busy = recording || pending || progress !== null
  const game = challenge(initial)
  const [tools, setTools] = useState(false)
  const showing = ready && !recording
  useEffect(() => editing?.(showing), [showing, editing])
  const others = room.members.filter(m => !m.isSelf)

  function repaint(f: number) {
    const el = canvas.current!
    const ctx = el.getContext('2d')!
    const photo = original.current
    el.width = photo ? Math.max(1, Math.round(photo.width * Math.min(1, 1080 / Math.max(photo.width, photo.height)))) : 840
    el.height = photo ? Math.max(1, Math.round(el.width / photo.width * photo.height)) : 630
    setMarks([])
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, el.width, el.height)
    if (photo) {
      ctx.filter = filters[f]!
      ctx.drawImage(photo, 0, 0, el.width, el.height)
      ctx.filter = 'none'
    }
    const copy = () => Object.assign(document.createElement('canvas'), { width: el.width, height: el.height })
    base.current = copy()
    base.current.getContext('2d')!.drawImage(el, 0, 0)
    layer.current = copy()
    setFilter(f)
  }
  /** Puts the ink back over the picture. */
  function show() {
    const ctx = canvas.current!.getContext('2d')!
    ctx.drawImage(base.current!, 0, 0)
    ctx.drawImage(layer.current!, 0, 0)
  }
  function redo(next: Mark[]) {
    const ctx = layer.current!.getContext('2d')!
    paint(ctx, 'clear')
    for (const m of next) paint(ctx, m)
    show()
    setMarks(next)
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

  useEffect(() => {
    // Android takes a quick stroke for a scroll that is still gliding, and swallows the next tap, such as on Undo.
    const el = canvas.current!
    const still = (e: TouchEvent) => e.preventDefault()
    el.addEventListener('touchstart', still, { passive: false })
    return () => el.removeEventListener('touchstart', still)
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
      setPhoto(true)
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
    // One finger at a time.
    if (start === !!line.current) return
    const el = e.currentTarget
    const rect = el.getBoundingClientRect()
    const at: [number, number] = [(e.clientX - rect.left) * el.width / rect.width, (e.clientY - rect.top) * el.height / rect.height]
    const ctx = layer.current!.getContext('2d')!
    if (start && stamp) {
      const mark = { stamp, at }
      paint(ctx, mark)
      setMarks([...marks, mark])
      setStamp('')
    } else if (start) {
      el.setPointerCapture(e.pointerId)
      line.current = { points: [at], ...(erasing ? {} : { color }) }
      paint(ctx, line.current)
      setMarks([...marks, line.current])
    } else {
      line.current!.points.push(at)
      paint(ctx, line.current!, line.current!.points.length - 1)
    }
    show()
  }

  /** A hunt without a photo still needs a picture. The task itself is its caption. */
  const poster = () => {
    const el = canvas.current!
    const ctx = el.getContext('2d')!
    el.width = 840
    el.height = 320
    ctx.fillStyle = '#0d9488'
    ctx.fillRect(0, 0, el.width, el.height)
    ctx.font = '160px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('🔎', el.width / 2, el.height / 2)
  }

  const send = async () => {
    if (busy) return
    setError('')
    setProgress(0)
    try {
      if (hunt && !photo) poster()
      const jpeg = (quality: number) => new Promise<Blob>((resolve, reject) =>
        canvas.current!.toBlob(b => b ? resolve(b) : reject(Error('Could not prepare photo.')), 'image/jpeg', quality))
      let blob = clip ?? await jpeg(.76)
      if (!clip && blob.size > maxBytes - 1024) blob = await jpeg(.5)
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
      {hunt && <label className="block space-y-2 text-lg font-bold">What should everyone find?
        <input aria-label="Caption" className="room-input text-base font-normal" value={caption} maxLength={240} onChange={e => setCaption(e.target.value)} /></label>}
      {hunt && !photo && <p>You can add a photo as a clue.</p>}
      {draw && !word && <>
        <p>Pick a word to draw. Everyone else guesses it.</p>
        {choices.map(w => <Button key={w} variant="secondary" className="w-full" onClick={() => setWord(w)}>{w}</Button>)}
        <button className="py-2 font-semibold text-brand-700 dark:text-brand-100" onClick={() => setChoices(threeWords())}>Different words</button>
      </>}
      {draw && word && <p className="text-center text-lg">Draw <b>{word}</b></p>}
      <div className={draw && !word ? 'hidden' : 'space-y-3'}>
      {!draw && !recording && (game || !ready) && <div className="grid grid-cols-2 gap-3">
        {['Take photo', 'Choose photo'].map((label, i) => <label key={label} className="studio-button studio-big">
          <span aria-hidden className="text-3xl">{['📷', '🖼️'][i]}</span>
          {label}<input type="file" aria-label={label} accept="image/*" capture={i ? undefined : 'environment'} disabled={busy}
            className="sr-only" onChange={e => { void choose(e.target.files?.[0]); e.target.value = '' }} />
        </label>)}
        {!game && !entry && ['Record video', 'Voice note'].map((label, i) => <button key={label} className="studio-button studio-big" disabled={busy} onClick={() => void record(!i)}>
          <span aria-hidden className="text-3xl">{['🎥', '🎙️'][i]}</span>{label}</button>)}
      </div>}
      <video ref={preview} muted autoPlay playsInline className={recording && preview.current?.srcObject ? 'w-full rounded-xl' : 'hidden'} />
      {recording && <p role="timer">Recording · {seconds}s</p>}
      {recording && <Button variant="danger" className="w-full" onClick={() => recorder.current?.stop()}>Stop recording</Button>}
      {clip && !recording && <Clip blob={clip} />}
      <canvas ref={canvas} aria-label="Drawing canvas" className={ready && !clip && !recording && (!hunt || photo) ? `mx-auto block ${game ? 'max-h-[58dvh]' : tools ? 'max-h-[40dvh]' : 'max-h-[60dvh]'} max-w-full touch-none rounded-xl border border-slate-300 bg-white` : 'hidden'}
        onPointerDown={e => { if (game || tools) ink(e, true) }} onPointerMove={e => ink(e, false)}
        onLostPointerCapture={() => { line.current = null }} />
      {showing && !game && <div className="flex justify-center gap-2">
        {clip ? <button className="min-h-11 rounded-full px-4 font-semibold" disabled={busy} onClick={() => { setClip(undefined); setReady(false) }}>↺ Start again</button> : <>
        <label className="flex min-h-11 cursor-pointer items-center rounded-full px-4 font-semibold focus-within:ring-2">🖼️ Change photo
          <input type="file" accept="image/*" disabled={busy} className="sr-only" onChange={e => { void choose(e.target.files?.[0]); e.target.value = '' }} /></label>
        <button className="min-h-11 rounded-full px-4 font-semibold aria-pressed:bg-white/20" aria-pressed={tools} onClick={() => { setTools(!tools); setStamp('') }}>✏️ {tools ? 'Done drawing' : 'Draw'}</button></>}
      </div>}
      {!clip && showing && (!hunt || photo) && (game || tools) && <>
        <div className="flex items-center justify-between gap-1">
          {colors.map(c => <button key={c} aria-label={'Ink ' + c} aria-pressed={color === c && !stamp && !erasing}
            className="size-7 rounded-full border border-slate-300 aria-pressed:ring-2 aria-pressed:ring-brand-500 aria-pressed:ring-offset-2"
            style={{ background: c }} onClick={() => { setColor(c); setStamp(''); setErasing(false) }} />)}
        </div>
        <div className="grid grid-cols-3 gap-2">
          <button className="studio-tool" disabled={!marks.length} onClick={() => redo(marks.slice(0, -1))}><UndoIcon size={20} />Undo</button>
          <button className="studio-tool" aria-pressed={erasing} onClick={() => { setErasing(!erasing); setStamp('') }}><EraserIcon size={20} />Eraser</button>
          <button className="studio-tool" disabled={!inked} onClick={() => redo([...marks, 'clear'])}>Clear</button>
        </div>
        {!draw && <div className="flex items-center justify-between">
          {['😆','❤️','✨','🔥','👀'].map(x => <button key={x} aria-pressed={stamp === x} className="rounded p-1 text-xl aria-pressed:bg-teal-200" onClick={() => { setStamp(x); setErasing(false) }}>{x}</button>)}
          <button aria-label="More stickers" aria-expanded={stickers} className="rounded p-1 text-xl" onClick={() => setStickers(!stickers)}>＋</button>
          {original.current && !inked && <button className="p-2 font-semibold" onClick={() => repaint((filter + 1) % filters.length)}>Filter</button>}
        </div>}
        {stickers && <EmojiPicker className="h-44" pick={x => { setStamp(x); setErasing(false); setStickers(false) }} />}
        <p className="text-xs">{erasing ? 'Rub out what you drew.' : draw ? 'No letters or numbers!' : stamp ? `Tap the picture to place ${stamp}` : 'Draw with your finger, or pick a sticker.'}</p>
      </>}
      {showing && !draw && !hunt && <input aria-label="Caption" placeholder="Add a caption" className="room-input"
        value={caption} maxLength={240} onChange={e => setCaption(e.target.value)} />}
      {showing && !game && !entry && <div className="flex items-stretch gap-2">
        {!recipient && <label className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-xl bg-white/10 pl-3 font-semibold">To
          <select aria-label="Send to" className="min-h-12 min-w-0 flex-1 rounded-xl bg-transparent pr-2 font-semibold [&>option]:text-black" value={mode === 'story' ? 'story' : to}
            onChange={e => {
              const v = e.target.value
              const once = mode === 'once'
              setTo(v === 'story' ? '' : v)
              setMode(v === 'story' ? 'story' : once ? 'once' : v ? 'day' : 'keep')
            }}>
            <option value="">Everyone</option>
            {others.length > 1 && others.map(m => <option key={m.pub} value={m.pub}>Only {m.name}{m.nameClash ? ' · ' + m.pub.slice(0, 4) : ''}</option>)}
            <option value="story">Story, for 24 hours</option>
          </select>
        </label>}
        {mode !== 'story' && <button role="switch" aria-checked={mode === 'once'} onClick={() => setMode(mode === 'once' ? to ? 'day' : 'keep' : 'once')}
          className="flex min-h-12 items-center gap-2 rounded-xl bg-white/10 px-3 font-semibold aria-checked:bg-brand-600">
          <span aria-hidden className="grid size-6 place-items-center rounded-full border-2 border-current text-xs font-bold">1</span>View once</button>}
      </div>}
      {showing && !game && (mode === 'once' || to) && <p className="text-center text-xs text-slate-300">
        {mode === 'once' ? 'It can be opened once, then it’s gone. Screenshots are still possible.' : 'It disappears after 24 hours.'}
        {to && ' Others can tell you sent something, but can’t open it.'}</p>}
      {error && <p role="alert" className="text-rose-600">{error}</p>}
      {(ready || progress !== null) && !recording && <Button className="min-h-14 w-full text-lg" disabled={busy || !ready || (draw && !inked) || (hunt && !caption.trim())} onClick={() => void send()}>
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
  if (blob.type === 'image/jpeg') return <img className="mx-auto max-h-[62dvh] rounded-xl" alt="Opened photo" src={src} />
  return blob.type.startsWith('audio') ? <audio controls className="w-full" src={src} /> :
    <video controls playsInline className="max-h-[48dvh] w-full rounded-xl" src={src} />
}
