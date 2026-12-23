import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { bufferSource, concatBytes } from '../../crypto/encoding'
import { challenge, decodeMedia, limited, mediaLabel, type Snap } from '../../messaging/media'
import { readDrawing, type Drawing } from '../../messaging/drawing'
import type { Mode } from '../../protocol/schema'
import type { RoomEngine } from '../../messaging/engine'
import type { RoomView } from '../../messaging/view'
import { Avatar, Button, Panel, Sheet } from './common'
import { Thread } from './Thread'
import { Clip, dailyPrompt, modeName, Studio } from './Studio'
import { inline, useThumbnail } from './SnapCard'
import { formatListTime } from '../format'

const visibility = (s: Snap) => s.to && s.mode === 'keep' && s.enc === 3
  ? 'Private · available until keys expire' : modeName[s.mode]

export type SnapPage = { list: true } | { create: Mode; replyTo?: string; recipient?: string } | { id: string }

export function Snaps({ room, engine, page, select }: {
  room: RoomView; engine: RoomEngine; page: SnapPage; select: (v: SnapPage | null) => void
}) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const self = room.members.find(m => m.isSelf)!.pub
  const name = (pub: string) => pub === self ? 'You' : room.members.find(m => m.pub === pub)?.name ?? 'Someone'
  const live = room.snaps.filter(s => !s.exp || now < s.exp)
  const current = 'id' in page ? live.find(s => s.id === page.id) : undefined
  const stories = live.filter(s => s.mode === 'story')
  const feed = live.filter(s => !challenge(s.mode) && s.mode !== 'story').reverse()
  const consumed = (s: Snap) => s.from !== self && limited(s.mode) && s.opened.includes(self)
  const [editing, setEditing] = useState(false)
  if (!('create' in page) && !('id' in page)) {
    const waiting = feed.filter(s => s.from !== self && !s.opened.includes(self) && !inline(s))
    const photos = feed.filter(inline)
    const rest = feed.filter(s => !waiting.includes(s) && !inline(s))
    const row = (s: Snap) => (
      <button key={s.id} disabled={consumed(s)} onClick={() => select({ id: s.id })}
        className="mb-2 flex w-full items-center gap-3 rounded-2xl bg-white px-4 py-3 text-left shadow-sm disabled:opacity-60 dark:bg-ink-800">
        <span className="text-2xl" aria-hidden>{consumed(s) ? '✓' : icons[mediaLabel(s)] ?? '📷'}</span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 font-semibold">{waiting.includes(s) && <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-red-600" />}
            <span className="truncate">{name(s.from)}{s.to && ` → ${name(s.to)}`} · {mediaLabel(s)}</span></span>
          <span className="block truncate text-sm text-slate-600 dark:text-slate-300">{consumed(s) ? 'Opened' : waiting.includes(s) ? 'Tap to open' :
            s.from === self ? s.opened.length ? 'Opened by ' + s.opened.map(name).join(', ') : s.queued || s.acked ? 'Not opened yet' : 'Waiting to send' : visibility(s)}</span>
        </span>
        <span className="text-xs text-slate-500">{formatListTime(s.ts)}</span>
      </button>
    )
    return (
      <Panel title="Snaps">
        <Button className="mb-5 min-h-14 w-full text-lg" onClick={() => select({ create: 'keep' })}><span aria-hidden>📷</span> Send a snap</Button>
        {waiting.length > 0 && <section className="mb-5"><h2 className="mb-2 text-lg font-bold">New</h2>{waiting.map(row)}</section>}
        <h2 className="text-lg font-bold">Story</h2>
        <p className="text-sm text-slate-600 dark:text-slate-300">Everyone sees it for 24 hours. Idea for today: {dailyPrompt().toLowerCase()}.</p>
        <div className="mt-2 mb-5 flex gap-4 overflow-x-auto pb-1">
          <button className="flex w-16 shrink-0 flex-col items-center gap-2 py-1 text-xs font-medium" aria-label="Add to story" onClick={() => select({ create: 'story' })}>
            <span aria-hidden className="grid size-[52px] place-items-center rounded-full border-2 border-dashed border-brand-600 text-2xl text-brand-700 dark:text-brand-100">＋</span>Add
          </button>
          {stories.map((s, i) => {
            const m = room.members.find(x => x.pub === s.from)
            return <button key={s.id} className="flex w-16 shrink-0 flex-col items-center gap-2 py-1 text-xs"
              aria-label={'Story ' + (i + 1) + ' by ' + name(s.from)} onClick={() => select({ id: s.id })}>
              <span className={`rounded-full p-0.5 ring-2 ${s.from === self || s.opened.includes(self) ? 'ring-slate-400' : 'ring-red-600'}`}>
                <Avatar size={48} emoji={m?.emoji ?? '📷'} color={m?.color ?? '#14b8a6'} />
              </span><span className="w-full truncate">{name(s.from)}</span>
            </button>
          })}
        </div>
        {photos.length > 0 && <section className="mb-5">
          <h2 className="mb-2 text-lg font-bold">Photos</h2>
          <div className="grid grid-cols-3 gap-1 overflow-hidden rounded-2xl">
            {photos.map(s => <Thumb key={s.id} snap={s} label={`${name(s.from)} · Photo`} open={() => select({ id: s.id })} />)}
          </div>
        </section>}
        {rest.length > 0 && <section><h2 className="mb-2 text-lg font-bold">Earlier</h2>{rest.map(row)}</section>}
        {!feed.length && !stories.length && <p className="py-4 text-center text-slate-600 dark:text-slate-300">Photos, videos and voice notes from this chat show up here.</p>}
      </Panel>
    )
  }
  const making = 'create' in page
  const game = challenge(making ? page.create : current?.mode ?? 'keep')
  const full = game || !making || editing
  const title = making ? challenge(page.create) ? modeName[page.create] : page.replyTo ? 'Reply with a photo' : 'Send a snap' :
    current ? challenge(current.mode) ? modeName[current.mode] : name(current.from) : 'Snap'
  const leave = () => select(null)
  return (
    <Sheet full={full} dark={full && !game} open title={title} onClose={leave}>
      <div className="text-slate-900 dark:text-white">
        {making ? (
          <Studio key={page.create} room={room} recipient={page.recipient} initial={page.create} engine={engine} replyTo={page.replyTo} editing={setEditing}
            sent={(id, mode) => {
              const hunt = room.snaps.find(s => s.id === page.replyTo && s.mode === 'hunt')
              select(hunt ? { id: hunt.id } : challenge(mode) ? { id } : mode === 'story' ? { list: true } : null)
            }} />
        ) : current ? <Viewer key={current.id} snap={current} room={room} engine={engine} self={self}
          name={name} select={select} back={leave} next={stories[stories.indexOf(current) + 1]} /> :
          <p className="text-sm">Waiting for this snap. It may have expired.</p>}
      </div>
    </Sheet>
  )
}

const icons: Record<string, string> = { Photo: '📷', Video: '🎥', 'Voice note': '🎙️' }

function Thumb({ snap, label, open }: { snap: Snap; label: string; open: () => void }) {
  const src = useThumbnail(snap)
  return <button aria-label={label} onClick={open} className="aspect-square bg-slate-200 dark:bg-ink-700">
    {src && <img src={src} alt="" className="h-full w-full object-cover" />}
  </button>
}

function ScreenshotNote({ name }: { name: string }) {
  return <p className="text-xs text-slate-600 dark:text-slate-300">
    {name} can see that you opened this. Sotto can’t detect screenshots.
  </p>
}

function Content({ snap }: { snap: Snap }) {
  const blob = useMemo(() => {
    try { return new Blob(decodeMedia(snap).map(bufferSource), { type: snap.mime }) }
    catch { return null }
  }, [snap.id, snap.data.length, snap.mime])
  if (!blob) return <p>Waiting for media… {snap.data.length}/{snap.parts.length}</p>
  return <div className="relative overflow-hidden rounded-xl bg-ink-900">
    <Clip blob={blob} />
    {snap.caption && !readDrawing(snap, []) && <p className="bg-black/75 px-2 py-2 text-center break-words text-white">{snap.caption}</p>}
  </div>
}

function DrawingStatus({ drawing: d, mine, name, reveal }: {
  drawing: Drawing; mine: boolean; name: (pub: string) => string; reveal: () => Promise<unknown>
}) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [sure, setSure] = useState(false)
  if (d.over) return <p role="status" className="text-center text-lg font-bold">
    {d.winner ? `🏆 ${name(d.winner)} got it!` : 'Nobody got it.'}{d.word && ` It was “${d.word}”.`}
  </p>
  if (!mine) return <p className="text-center" aria-label={d.letters.join(' and ') + ' letters'}>
    <span aria-hidden className="font-mono text-2xl font-bold tracking-[.3em]">{d.letters.map(n => '_'.repeat(n)).join(' ')}</span>
    <span className="block">{d.letters.join(' + ')} letters</span>
  </p>
  return <div className="text-center">
    <p role="status">You drew <b>{d.word}</b>. Waiting for someone to guess it.</p>
    {d.word && <button className="p-2 font-semibold text-brand-700 dark:text-brand-100" disabled={busy} onClick={() => {
      if (!sure) return setSure(true)
      setBusy(true)
      setFailed(false)
      void reveal().catch(() => setFailed(true)).finally(() => setBusy(false))
    }}>{sure ? 'Tap again to end the game' : 'Reveal the word'}</button>}
    {failed && <p role="alert">Couldn’t reveal it. Try again.</p>}
  </div>
}

function Viewer({ snap: s, room, engine, self, name, select, next, back: leave }: {
  snap: Snap; room: RoomView; engine: RoomEngine; self: string; name: (pub: string) => string
  select: (page: SnapPage | null) => void; back: () => void; next?: Snap
}) {
  const mine = s.from === self
  const one = limited(s.mode) && !mine
  // Opening a one-time snap removes our copy of its media, so keep what we
  // decoded for as long as this viewer is on screen.
  const [held, setHeld] = useState<Snap>()
  const shown = held ?? s
  const [direct, setDirect] = useState<{ blob: Blob; caption: string }>()
  const [unavailable, setUnavailable] = useState(false)
  const complete = s.data.length === s.parts.length
  useEffect(() => {
    if (!s.to || !complete) return
    let active = true
    const decrypt = async () => {
      const { caption, bytes } = await engine.readDirect(s.from, s.to!, concatBytes(...decodeMedia(s)), s.enc)
      if (active) setDirect({ caption, blob: new Blob([bufferSource(bytes)], { type: s.mime }) })
    }
    void decrypt().catch(() => { if (active) setUnavailable(true) })
    return () => { active = false }
  }, [engine, s.id, complete])
  const [visible, setVisible] = useState(mine || challenge(s.mode) || (!one && s.opened.includes(self)))
  const [opening, setOpening] = useState(false)
  const [failed, setFailed] = useState(false)
  const [remaining, setRemaining] = useState(10)
  const leaving = useRef(leave)
  leaving.current = leave
  const back = useCallback(() => leaving.current(), [])
  const open = async () => {
    setOpening(true)
    setFailed(false)
    try {
      setHeld({ ...s, data: [...s.data] })
      await engine.markOpened(s)
      setVisible(true)
    } catch { setHeld(undefined); setFailed(true); setOpening(false) }
  }
  // Tapping it was the decision to open it, so open as soon as it's here.
  const openable = !visible && complete && (!s.to || !!direct) && !(one && s.opened.includes(self))
  const started = useRef(false)
  useEffect(() => {
    if (!openable || started.current) return
    // Never use up a one-time snap while nobody is looking.
    const go = () => {
      if (document.hidden || started.current) return
      started.current = true
      void open()
    }
    go()
    document.addEventListener('visibilitychange', go)
    return () => document.removeEventListener('visibilitychange', go)
  }, [openable])
  useEffect(() => {
    if (!visible || !one) return
    const end = Date.now() + 10000
    const hide = () => { if (document.hidden || Date.now() >= end && s.mode === 'ten') back() }
    const timer = setInterval(() => {
      setRemaining(Math.max(0, Math.ceil((end - Date.now()) / 1000)))
      hide()
    }, 250)
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', back)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', back)
    }
  }, [visible, one, s.mode, back])
  if (!visible && !opening && one && s.opened.includes(self)) return <p>Already opened</p>
  if (mine && limited(s.mode) && s.opened.length && shown.data.length < shown.parts.length)
    return <p>Opened by {s.opened.map(name).join(', ')}. The media has been removed.</p>
  if (shown.data.length < shown.parts.length) return <p>Waiting for media… {shown.data.length}/{shown.parts.length}</p>
  if (s.to && !direct) return unavailable ? <p role="alert">Couldn’t open this private snap. Try syncing both devices. If the key has expired, ask for a new snap.</p> : <p>Preparing snap…</p>
  if (!visible) return failed ? <div className="space-y-3">
    <p role="alert">Couldn’t open it. Please try again.</p>
    <Button className="w-full" onClick={() => void open()}>Try again</Button>
  </div> : <p>Opening…</p>
  const replies = room.snaps.filter(x => x.replyTo === s.id && !x.to && x.mime === 'image/jpeg' && x.mode === 'keep')
  const winner = room.notes.get(s.id)?.find(n => n.from === s.from && n.award)?.award
  const notes = room.notes.get(s.id) ?? []
  const drawing = readDrawing(s, notes)
  const ended = drawing ? drawing.over : !!winner
  const original = room.messages.find(m => m.id === s.replyTo)
  const won = winner && (notes.find(n => n.id === winner) ?? replies.find(x => x.id === winner))?.from
  const thing = s.mode === 'hunt' ? 'photo' : 'caption'
  const joined = (s.mode === 'hunt' ? replies : notes).some(x => x.from === self)
  const waiting = !(s.mode === 'hunt' ? replies : notes).some(x => x.from !== s.from)
  const challengeStatus = ended ? won ? `🏆 ${name(won)} won!` : 'Finished' :
    mine ? waiting ? `Waiting for ${thing}s. You pick the winner.` : `Pick the best ${thing}.` :
    joined ? `Sent! ${name(s.from)} picks the winner.` : s.mode === 'hunt' ? `Send a photo of it. ${name(s.from)} picks the winner.` : `Suggest a caption. ${name(s.from)} picks the winner.`
  return (
    <div className="space-y-3 text-sm">
      {original && <p className="truncate">Reply to {name(original.from)} · {original.text}</p>}
      {!challenge(s.mode) && <p className="text-center text-slate-600 dark:text-slate-300">{visibility(s)}</p>}
      {s.mode === 'ten' && one && <p role="status">{remaining} seconds left</p>}
      {direct ? <><Clip blob={direct.blob} /><p className="break-words">{direct.caption}</p></> : <Content snap={shown} />}
      {one && <ScreenshotNote name={s.to ? name(s.from) : 'Everyone here'} />}
      {challenge(s.mode) ? <>
        {s.mode !== 'draw' && <p role="status" className="text-center text-lg font-bold">{challengeStatus}</p>}
        {s.mode === 'hunt' && <>
          {!mine && !winner && <Button onClick={() => select({ create: 'keep', replyTo: s.id })}>{replies.some(x => x.from === self) ? 'Submit another photo' : 'Submit a photo'}</Button>}
          {replies.map(x => <div key={x.id} className="my-2">
            <Content snap={x} />
            <b>{name(x.from)} {winner === x.id && '🏆 Winner'}</b>
            {mine && !winner && x.from !== self && <button className="ml-3 font-bold" onClick={() => void engine.publish('thread', { root: s.id, award: x.id, text: 'Winner' })}>Pick winner</button>}
          </div>)}
        </>}
        {drawing && <DrawingStatus drawing={drawing} mine={mine} name={name}
          reveal={() => engine.publish('thread', { root: s.id, text: drawing.word! })} />}
        {s.mode === 'draw' && !drawing && mine && !ended && <p>Pick the winning guess below.</p>}
        {s.mode === 'draw' && ended && <Button className="w-full" onClick={() => select({ create: 'draw' })}>
          {drawing?.winner === self ? 'Your turn to draw' : 'Draw the next one'}
        </Button>}
        {s.mode !== 'draw' && ended && <Button className="w-full" onClick={() => select({ create: s.mode })}>Start another</Button>}
        <Thread drawing={drawing} unchecked={s.mode === 'draw' && !drawing && !mine && !ended ? name(s.from) : undefined} silent={s.mode === 'draw' && mine && !ended} voting={s.mode === 'caption'} root={s.id} room={room} engine={engine} judge={s.mode === 'hunt' ? undefined : s.from}
          prompt={s.mode === 'draw' && !ended ? 'Guess the drawing' : s.mode === 'caption' && !ended ? 'Suggest a caption' : 'Game message'} />
      </> : <>
        <div className="flex flex-wrap items-center gap-3">
          {[...new Set(['❤️','😂','🔥','😮','👏', ...s.reactions.map(r => r.emoji)])].map(emoji => <button key={emoji} aria-label={'React ' + emoji}
            className="p-1 text-lg" onClick={() => void engine.react(s.id, emoji, !s.reactions.find(r => r.emoji === emoji)?.mine)}>
            {emoji} {s.reactions.find(r => r.emoji === emoji)?.count}
          </button>)}
          <button className="font-semibold" onClick={() => select({ create: 'keep', replyTo: s.id, recipient: s.to ? mine ? s.to : s.from : undefined })}>Photo reply</button>
        </div>
        {s.mode === 'story' && next && <Button onClick={() => select({ id: next.id, list: true })}>Next story</Button>}
        {mine && !inline(s) && <p>{s.opened.length ? 'Opened by ' + s.opened.map(name).join(', ') : 'Not opened yet'}{s.to && ' · Only you can see this'}</p>}
      </>}
    </div>
  )
}
