import { useState } from 'react'
import type { RoomEngine } from '../../messaging/engine'
import type { RoomView } from '../../messaging/view'
import { displayMove } from '../../messaging/cards'
import { nearly, tidyGuess, type Drawing } from '../../messaging/drawing'
import { Button } from './common'

export function Thread({ root, room, engine, judge, voting, prompt = 'Game message', drawing, silent, unchecked, playing }: {
  root: string; room: RoomView; engine: RoomEngine; judge?: string; voting?: boolean; prompt?: string
  drawing?: Drawing; silent?: boolean
  /** Cards are for remembering, so what was played stays hidden until the game is over. */
  playing?: boolean
  /** Who decides, for drawings from before guesses were checked by the game */
  unchecked?: string
}) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [picking, pick] = useState('')
  const notes = room.notes.get(root) ?? []
  const moves = (room.gameLog.get(root) ?? []).filter(m => !playing || (m.superseded && m.mine))
  const guessing = drawing && !drawing.over
  const winner = drawing ? drawing.guess : notes.find(n => n.from === judge && n.award)?.award
  const self = room.members.find(m => m.isSelf)!.pub
  const mine = notes.findLast(n => n.from === self && !n.award)
  const verdict = !mine || silent ? undefined : unchecked ? `Sent. ${unchecked} will say if it’s right.` :
    guessing ? nearly(drawing, mine.text) ? `So close! “${mine.text}” is nearly it.` : `Not “${mine.text}”. Try again!` : undefined
  async function send(award?: string) {
    if (busy || (!award && !text.trim())) return
    setBusy(true)
    setFailed(false)
    try {
      await engine.publish('thread', { root, text: award ? 'Winner' : guessing ? tidyGuess(drawing, text.trim()) : text.trim(), award })
      if (!award) setText('')
    } catch { setFailed(true) }
    finally { setBusy(false) }
  }
  return (
    <section className="mt-3 border-t border-slate-400/30 pt-3">
      {moves.length > 0 && <details className="mb-3 text-sm">
        <summary className="cursor-pointer font-semibold">Move history · {moves.length}</summary>
        <ol className="max-h-44 overflow-y-auto py-2">
          {moves.map(m => <li key={m.id} className="py-1 break-words">
            <b>{m.mine ? 'You' : room.members.find(x => x.pub === m.from)?.name ?? 'Someone'}</b>{' '}
            {m.superseded ? <s>{displayMove(m.text)}</s> : displayMove(m.text)}
            {m.superseded && <span className="text-slate-600 dark:text-slate-300"> · Didn’t count: another move reached this turn first</span>}
          </li>)}
        </ol>
      </details>}
      <h3 className="text-sm font-semibold">{guessing ? 'Guesses' : 'Game chat'} · {notes.filter(n => !n.award).length}</h3>
      <div className="my-2 flex max-h-48 flex-col-reverse gap-1 overflow-y-auto text-sm" aria-label="Game discussion">
        {notes.slice().reverse().filter(n => !n.award).map(n => (
          <div key={n.id} className="rounded-lg bg-slate-100 px-3 py-2 break-words dark:bg-ink-700">
            <b>{n.from === self ? 'You' : room.members.find(m => m.pub === n.from)?.name ?? 'Someone'} </b>
            {n.text}
            {(voting && (!winner || n.votes.length > 0)) && <button disabled={n.from === self || !!winner} aria-pressed={n.votes.includes(self)}
              className="ml-2 rounded-full border border-brand-500 px-2 py-1 aria-pressed:bg-brand-100 aria-pressed:text-ink-900"
              onClick={() => void engine.react(n.id, '👍', !n.votes.includes(self)).catch(() => setFailed(true))}>
              Vote · {n.votes.length}
            </button>}
            {n.id === winner && <strong> 🏆 Winner</strong>}
            {guessing && <span className="float-right ml-2 text-slate-600 dark:text-slate-300">{nearly(drawing, n.text) ? 'Close' : '✕ No'}</span>}
            {judge === self && !winner && !drawing?.over && n.from !== self && (
              <button className="ml-2 font-bold text-brand-700 dark:text-brand-100" onClick={() => picking === n.id || drawing ? void send(n.id) : pick(n.id)}>{drawing ? 'Accept' : picking === n.id ? 'Tap again to pick' : 'Pick winner'}</button>
            )}
          </div>
        ))}
      </div>
      {verdict && <p key={mine!.id} role="status" className="mb-2 rounded-lg bg-amber-100 px-3 py-2 font-semibold break-words text-amber-900 dark:bg-amber-900 dark:text-amber-50">{verdict}</p>}
      {!silent && <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void send() }}>
        <input className="room-input min-w-0 flex-1" value={text} onChange={e => setText(e.target.value)}
          placeholder={prompt} aria-label={prompt} maxLength={500} />
        <Button disabled={busy || !text.trim()} type="submit">{guessing ? 'Guess' : 'Post'}</Button>
      </form>}
      {failed && <p role="alert">Couldn’t save your reply. Try again.</p>}
    </section>
  )
}
