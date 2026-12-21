import { useCallback, useEffect, useMemo, useState } from 'react'
import { bufferSource, concatBytes } from '../../crypto/encoding'
import { challenge, decodeMedia, limited, mediaLabel, type Snap } from '../../messaging/media'
import { readDrawing, type Drawing } from '../../messaging/drawing'
import type { Mode } from '../../protocol/schema'
import type { RoomEngine } from '../../messaging/engine'
import type { RoomView } from '../../messaging/view'
import { Avatar, Button, Sheet } from './common'
import { Thread } from './Thread'
import { Clip, dailyPrompt, modeName, Studio } from './Studio'
import { formatListTime } from '../format'

const visibility = (s: Snap) => s.to && s.mode === 'keep' && s.enc === 3
  ? 'Private · available until keys expire' : modeName[s.mode]

export type SnapPage = { list: true } | { create: Mode; replyTo?: string; recipient?: string } | { id: string }

export function Snaps({ room, engine, page, select }: {
  room: RoomView; engine: RoomEngine; page: SnapPage; select: (v: SnapPage | null) => void
}) {
  const close = useCallback(() => select(null), [select])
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
  const title = 'create' in page ? challenge(page.create) ? modeName[page.create] : 'Create a snap' :
    current ? name(current.from) + ' · ' + visibility(current) : 'Room snaps'
  return (
    <Sheet open title={title} onClose={close}>
      <div className="text-slate-900 dark:text-white">
        {'create' in page ? (
          <Studio key={page.create} room={room} recipient={page.recipient} initial={page.create} engine={engine} replyTo={page.replyTo}
            sent={(id, mode) => {
              const hunt = room.snaps.find(s => s.id === page.replyTo && s.mode === 'hunt')
              select(hunt ? { id: hunt.id } : challenge(mode) ? { id } : { list: true })
            }} />
        ) : 'id' in page ? (
          <>
            {current ? <Viewer key={current.id} snap={current} room={room} engine={engine} self={self}
              name={name} select={select} next={stories[stories.indexOf(current) + 1]} /> :
              <p className="text-sm">Waiting for this snap. It may have expired.</p>}
            <button className="mt-3 py-2 font-semibold text-brand-700 dark:text-brand-100" onClick={() => select({ list: true })}>All snaps</button>
          </>
        ) : (
          <>
            <div className="mb-4 rounded-2xl bg-brand-800 p-4 text-white">
              <p className="text-xs font-medium text-teal-100">Today’s photo prompt</p>
              <p className="mt-1 mb-4 text-xl font-bold">{dailyPrompt()}</p>
              <button className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-brand-800"
                onClick={() => select({ create: 'story' })}>＋ Add to story</button>
            </div>
            <h3 className="font-semibold">Shared story · 24 hours</h3>
            <div className="my-3 flex gap-4 overflow-x-auto">
              {!stories.length && <p className="text-sm text-slate-500">Be the first to share a moment today.</p>}
              {stories.map((s, i) => {
                const m = room.members.find(x => x.pub === s.from)
                return <button key={s.id} className="flex w-16 shrink-0 flex-col items-center gap-2 py-1 text-xs"
                  aria-label={'Story ' + (i + 1) + ' by ' + name(s.from)} onClick={() => select({ id: s.id })}>
                  <span className={`rounded-full p-0.5 ring-2 ${s.opened.includes(self) ? 'ring-slate-400' : 'ring-brand-500'}`}>
                    <Avatar size={48} emoji={m?.emoji ?? '📷'} color={m?.color ?? '#14b8a6'} />
                  </span><span className="w-full truncate">{name(s.from)}</span>
                </button>
              })}
            </div>
            <Button className="w-full" onClick={() => select({ create: 'once' })}>New snap</Button>
            <p className="mt-3 text-xs text-slate-500">Opening a room snap shares your name with the room. Opening a private snap tells only its sender.</p>
            {feed.map(s => (
              <button key={s.id} disabled={consumed(s)} onClick={() => select({ id: s.id })}
                className="flex w-full items-center gap-3 border-b border-slate-400/25 py-4 text-left disabled:opacity-60">
                <span className="text-xl">{consumed(s) ? '✓' : mediaLabel(s) === 'Photo' ? '📷' : mediaLabel(s) === 'Video' ? '🎥' : '🎙️'}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{name(s.from)}{s.to && ` → ${name(s.to)}`} · {mediaLabel(s)}</span>
                  <span className="text-sm">{consumed(s) ? 'Opened' : visibility(s)}
                    {s.replyTo && ' · Reply'}{s.from === self && (s.queued ? ' · Queued' : !s.acked && ' · Waiting to send')}
                    {s.from === self && s.opened.length > 0 && ' · Opened by ' + s.opened.map(name).join(', ')}
                  </span>
                </span>
                <span className="text-xs">{formatListTime(s.ts)}</span>
              </button>
            ))}
          </>
        )}
      </div>
    </Sheet>
  )
}

export function ScreenshotNote() {
  return <p className="text-xs text-slate-600 dark:text-slate-300">
    Sotto can’t detect or block screenshots or screen recording, so the sender won’t be told if you capture this.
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
      setBusy(true)
      setFailed(false)
      void reveal().catch(() => setFailed(true)).finally(() => setBusy(false))
    }}>Reveal the word</button>}
    {failed && <p role="alert">Couldn’t reveal it. Try again.</p>}
  </div>
}

function Viewer({ snap: s, room, engine, self, name, select, next }: {
  snap: Snap; room: RoomView; engine: RoomEngine; self: string; name: (pub: string) => string
  select: (page: SnapPage | null) => void; next?: Snap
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
  const back = useCallback(() => select({ list: true }), [select])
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
  if (!visible) {
    return <div className="space-y-4">
      <p>{s.to ? 'Only ' + name(s.from) + ' learns that you opened it.' : 'Opening shares your name with the room.'}
        {one && ' You can only open this once, then it’s removed from this device.'}</p>
      {one && <ScreenshotNote />}
      <Button className="w-full" disabled={opening} onClick={async () => {
        setOpening(true)
        try {
          setHeld({ ...s, data: [...s.data] })
          await engine.markOpened(s)
          setVisible(true)
        } catch { setHeld(undefined); setFailed(true); setOpening(false) }
      }}>Open snap</Button>
      {failed && <p role="alert">Couldn’t save the opening. Please try again.</p>}
    </div>
  }
  const replies = room.snaps.filter(x => x.replyTo === s.id && !x.to && x.mime === 'image/jpeg' && x.mode === 'keep')
  const winner = room.notes.get(s.id)?.find(n => n.from === s.from && n.award)?.award
  const notes = room.notes.get(s.id) ?? []
  const drawing = readDrawing(s, notes)
  const ended = drawing ? drawing.over : !!winner
  const original = room.messages.find(m => m.id === s.replyTo)
  return (
    <div className="space-y-3 text-sm">
      {original && <p className="truncate">Reply to {name(original.from)} · {original.text}</p>}
      {s.mode === 'ten' && one && <p role="status">{remaining} seconds left</p>}
      {direct ? <><Clip blob={direct.blob} /><p className="break-words">{direct.caption}</p></> : <Content snap={shown} />}
      {challenge(s.mode) ? <>
        {s.mode === 'hunt' && <>
          {!mine && !winner && <Button onClick={() => select({ create: 'keep', replyTo: s.id })}>Submit a photo</Button>}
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
        <Thread drawing={drawing} silent={s.mode === 'draw' && mine && !ended} voting={s.mode === 'caption'} root={s.id} room={room} engine={engine} judge={s.mode === 'hunt' ? undefined : s.from}
          prompt={s.mode === 'draw' && !ended ? 'Guess the drawing' : s.mode === 'caption' ? 'Suggest a caption' : 'Game message'} />
      </> : <>
        <div className="flex flex-wrap items-center gap-3">
          {['❤️','😂','🔥'].map(emoji => <button key={emoji} aria-label={'React ' + emoji}
            className="p-1 text-lg" onClick={() => void engine.react(s.id, emoji, !s.reactions.find(r => r.emoji === emoji)?.mine)}>
            {emoji} {s.reactions.find(r => r.emoji === emoji)?.count}
          </button>)}
          <button className="font-semibold" onClick={() => select({ create: 'once', replyTo: s.id, recipient: s.to ? mine ? s.to : s.from : undefined })}>Photo reply</button>
        </div>
        {s.mode === 'story' && next && <Button onClick={() => select({ id: next.id })}>Next story</Button>}
        {mine && <p>Opened by {s.opened.map(name).join(', ') || 'nobody yet'}{s.to && ' · Only you can see this'}</p>}
      </>}
    </div>
  )
}
