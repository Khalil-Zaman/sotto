import { useCallback, useState } from 'react'
import type { RoomEngine } from '../../messaging/engine'
import type { RoomView } from '../../messaging/view'
import { boardNames, type BoardKind } from '../../protocol/boards'
import { StrategyBoard, Token } from './StrategyBoard'
import { boardInvite, games, kinds, invitation, gameName, isCardRound, type RoomGame, gameStatus, gameOver, myTurn, canPlay, target, finished, moveText, type Round } from '../../messaging/games'
import { cardGames, cardKinds, cardInvite } from '../../messaging/cards'
import { CardTable } from './CardTable'
import { Thread } from './Thread'
import { challenge, challengeNames, mediaLabel, type Challenge } from '../../messaging/media'
import { readDrawing } from '../../messaging/drawing'
import { Sheet } from './common'

export function Games({ room, engine, rounds, active, select, create, view }: {
  room: RoomView
  engine: RoomEngine
  rounds: Map<string, RoomGame>
  active: string | null
  select: (id: string | null) => void
  create: (mode: Challenge) => void
  view: (id: string) => void
}) {
  const close = useCallback(() => select(null), [select])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const self = room.members.find(m => m.isSelf)!.pub
  const name = (pub: string) => pub === self ? 'You' : room.members.find(m => m.pub === pub)?.name ?? 'Someone'
  const round = rounds.get(active ?? '')
  const send = async (text: string, parent?: string) => {
    if (busy) return
    setBusy(true)
    setError(false)
    try {
      const event = await engine.sendChat(text, parent)
      if (!parent) select(event.id)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  const status = (r: RoomGame) => gameStatus(r, self, name)
  const ordered = [...rounds.values()].reverse().sort((a, b) => Number(myTurn(b, self)) - Number(myTurn(a, self)))
  const challenges = room.snaps.filter(s => challenge(s.mode)).reverse()
  const section = (done: boolean) => {
    const matches = ordered.filter(r => gameOver(r) === done)
    const creative = challenges.filter(s => {
      const notes = room.notes.get(s.id) ?? []
      return (readDrawing(s, notes)?.over ?? notes.some(n => n.from === s.from && n.award)) === done
    })
    if (!matches.length && !creative.length) return null
    return <section className="mb-4 border-b border-slate-400/25 pb-3">
      <h3 className="mb-1 font-bold">{done ? 'Completed games' : 'In progress'}</h3>
      {matches.map(r => (
        <button key={r.id} className="block w-full py-2 text-left" onClick={() => select(r.id)}>
          <span className="block truncate font-semibold">{gameName(r)} · {r.players.map(name).join(' vs ')}</span>
          <span className="text-sm text-brand-700 dark:text-brand-100">{status(r)}
            {!isCardRound(r) && ' · ' + r.moves.length + ' moves'} · {room.notes.get(r.id)?.length ?? 0} replies
          </span>
        </button>
      ))}
      {creative.map(s => (
        <button key={s.id} className="block w-full truncate py-2 text-left" onClick={() => view(s.id)}>
          <span className="block truncate font-semibold">{mediaLabel(s)} · {name(s.from)}</span>
          <span className="text-sm text-brand-700 dark:text-brand-100">{challengeText(s)} · {room.notes.get(s.id)?.length ?? 0} replies</span>
        </button>
      ))}
    </section>
  }
  const challengeText = (s: RoomView['snaps'][number]) => {
    const d = readDrawing(s, room.notes.get(s.id) ?? [])
    if (!d) return s.caption || 'Open challenge'
    if (d.over) return d.winner ? name(d.winner) + ' guessed ' + (d.word ?? 'it') : 'It was ' + d.word
    return s.from === self ? 'Waiting for guesses' : 'Your guess · ' + d.letters.join(' + ') + ' letters'
  }
  return (
    <Sheet open={active !== null} title={round ? gameName(round) : 'Room games'} onClose={close}>
      <div className="text-slate-900 dark:text-slate-100">
        {round && isCardRound(round) ? (
          <>
            <CardTable round={round} self={self} name={name} busy={busy} send={send} seed={id => engine.cardSeed(id)} />
            <div className="flex justify-between font-semibold text-brand-700 dark:text-brand-100">
              <button className="py-3" onClick={() => select('')}>All games</button>
              {!!round.table?.winners.length && <button disabled={busy} onClick={() => void send(cardInvite(round.kind))}>Play again</button>}
            </div>
          </>
        ) : round && 'position' in round ? (
          <>
            <StrategyBoard key={round.moves.at(-1) ?? round.id} round={round} self={self} name={name}
              busy={busy} send={text => void send(text, round.moves.at(-1) ?? round.id)} />
            <div className="flex justify-between font-semibold text-brand-700 dark:text-brand-100">
              <button className="py-3" onClick={() => select('')}>All games</button>
              {gameOver(round) && <button disabled={busy} onClick={() => void send(boardInvite(round.kind))}>Play again</button>}
            </div>
          </>
        ) : round ? (
          <>
            <div className="flex gap-3 text-sm font-semibold">
              {['X', 'O'].map((mark, i) => (
                <span key={mark} className="flex min-w-0 flex-1 items-center gap-2">
                  <Piece mark={mark} />
                  <span className="truncate">{round.players[i] ? name(round.players[i]!) : 'Open seat'}</span>
                </span>
              ))}
            </div>
            <p role="status" className="my-3 text-center text-lg font-bold">{status(round)}</p>
            <Board round={round} enabled={!busy && canPlay(round, self)}
              play={n => void send(moveText(round, n), round.moves.at(-1) ?? round.id)} />
            <p className="my-3 text-center text-sm text-slate-600 dark:text-slate-300">
              {round.kind === 'four' ? 'Drop a piece into a column. Line up four to win.' : 'Pick a square. Line up three to win.'}
            </p>
            <div className="flex justify-between font-semibold text-brand-700 dark:text-brand-100">
              <button className="py-3" onClick={() => select('')}>All games</button>
              {finished(round) && <button disabled={busy} onClick={() => void send(invitation(round.kind))}>Play again</button>}
            </div>
          </>
        ) : (
          <>
            {section(false)}
            <h3 className="text-sm font-semibold text-slate-600 dark:text-slate-300">Creative games · Everyone</h3>
            <div className="mt-2 mb-5 grid grid-cols-3 gap-2">
              {(['draw','caption','hunt'] as const).map((k, i) => (
                <button key={k} className="rounded-xl bg-brand-50 px-1 py-3 text-xs font-semibold text-brand-800 dark:bg-ink-700 dark:text-brand-100" onClick={() => create(k)}>
                  <span className="mb-1 block text-2xl">{['🎨','💬','🔎'][i]}</span>{challengeNames[k]}
                </button>
              ))}
            </div>
            <h3 className="text-sm font-semibold text-slate-600 dark:text-slate-300">Card tables</h3>
            {cardKinds.map((k, i) => (
              <button key={k} disabled={busy} className="flex w-full items-center gap-3 rounded-xl py-3 text-left hover:bg-brand-50 dark:hover:bg-ink-700"
                onClick={() => void send(cardInvite(k))}>
                <span aria-hidden className="flex size-[60px] shrink-0 items-center justify-center -space-x-3 rounded-xl bg-[#104c44]">
                  <span className="grid h-10 w-7 -rotate-12 place-items-center rounded bg-white text-ink-900 shadow">{['♥','♠','♣','♠'][i]}</span>
                  <span className="grid h-10 w-7 rotate-12 place-items-center rounded bg-white text-lg font-bold text-rose-700 shadow">{['7','10','A','8'][i]}</span>
                </span>
                <span className="flex-1 font-semibold">{cardGames[k].name}
                  <span className="block text-xs font-normal text-slate-600 dark:text-slate-300">{cardGames[k].hint} · {cardGames[k].min}–5 players</span>
                </span>
                <span className="pr-2 text-sm font-bold text-brand-700 dark:text-brand-100">Start</span>
              </button>
            ))}
            <h3 className="mt-2 border-t border-slate-400/30 pt-4 text-sm font-semibold text-slate-600 dark:text-slate-300">Boards · 2 players</h3>
            {(Object.keys(boardNames) as BoardKind[]).map(k => (
              <button key={k} disabled={busy} className="flex w-full items-center gap-3 rounded-xl py-3 text-left hover:bg-brand-50 dark:hover:bg-ink-700"
                onClick={() => void send(boardInvite(k))}>
                <span aria-hidden className="grid size-[60px] place-items-center rounded-xl bg-brand-800 p-2">
                  <Token kind={k} piece={k === 'chess' ? 'N' : 'K'} />
                </span>
                <span className="flex-1 font-semibold">{boardNames[k]}
                  <span className="block text-xs font-normal text-slate-600 dark:text-slate-300">
                    {k === 'chess' ? 'Checkmate the king' : 'Jump, capture and crown'}
                  </span>
                </span>
                <span className="pr-2 text-sm font-bold text-brand-700 dark:text-brand-100">Start</span>
              </button>
            ))}
            {kinds.map(k => (
              <button key={k} disabled={busy} className="flex w-full items-center gap-3 rounded-xl py-3 text-left hover:bg-brand-50 dark:hover:bg-ink-700"
                onClick={() => void send(invitation(k))}>
                <span aria-hidden className="grid grid-cols-3 gap-1 rounded-xl bg-brand-800 p-2">
                  {[...(k === 'four' ? '   O  XXO' : 'X OOXX  O')].map((m, i) =>
                    <span key={i} className={`size-3 ${k === 'four' ? 'rounded-full' : 'rounded-sm'} ${m === 'X' ? 'bg-brand-100' : m === 'O' ? 'bg-rose-300' : 'bg-white/15'}`} />)}
                </span>
                <span className="flex-1 font-semibold">{games[k].name}</span>
                <span className="pr-2 text-sm font-bold text-brand-700 dark:text-brand-100">Start</span>
              </button>
            ))}
            {section(true)}
          </>
        )}
        {round && <Thread key={round.id} root={round.id} room={room} engine={engine} />}
        {error && <p role="alert">Couldn’t save your move. Please try again.</p>}
      </div>
    </Sheet>
  )
}

function Piece({ mark }: { mark: string }) {
  return <span className={`grid size-8 shrink-0 place-items-center rounded-full font-black text-ink-900 ${mark === 'X' ? 'bg-brand-100' : 'bg-rose-300'}`}>{mark}</span>
}

function Board({ round: r, enabled, play }: { round: Round; enabled: boolean; play: (n: number) => void }) {
  const four = r.kind === 'four'
  const { width, height } = games[r.kind]
  return (
    <div className={`mx-auto grid gap-1 rounded-2xl bg-ink-700 p-2 ${four ? 'grid-cols-7' : 'max-w-72 grid-cols-3'}`}>
      {Array.from({ length: four ? width : 9 }, (_, n) => {
        const i = target(r, n)
        const indices = four ? Array.from({ length: height }, (_, y) => n + y * width) : [n]
        const label = four ? 'Column ' + (n + 1) : 'Square ' + 'ABC'[n % 3] + (1 + Math.floor(n / 3))
        return (
          <button key={n} disabled={!enabled || i < 0 || !!r.cells[i]} onClick={() => play(n)}
            aria-label={label + ', ' + indices.map(j => r.cells[j] || 'empty').join(', ')}
            className="group grid gap-1 rounded-lg focus-visible:outline-2 focus-visible:outline-white enabled:cursor-pointer enabled:hover:bg-white/20">
            {indices.map(j => {
              const mark = r.cells[j]
              return <span key={j} className={`grid aspect-square w-full place-items-center font-black text-ink-900
                ${four ? 'rounded-full text-lg' : 'rounded-xl text-4xl'}
                ${mark === 'X' ? 'bg-brand-100' : mark ? 'bg-rose-300' : 'bg-black/35 group-enabled:group-hover:bg-white/10'}
                ${r.winning.includes(j) ? 'ring-2 ring-amber-300 ring-inset' : ''}`}>{mark}</span>
            })}
          </button>
        )
      })}
    </div>
  )
}
