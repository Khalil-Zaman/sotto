import { useEffect, useState } from 'react'
import type { RoomEngine } from '../../messaging/engine'
import type { RoomView } from '../../messaging/view'
import { boardNames, type BoardKind } from '../../protocol/boards'
import { navigate } from '../router'
import { GameTile } from './GameTile'
import { StrategyBoard } from './StrategyBoard'
import { boardInvite, games, kinds, invitation, gameName, isCardRound, type RoomGame, gameStatus, gameOver, canPlay, target, finished, moveText, type Round } from '../../messaging/games'
import { cardKinds, cardInvite } from '../../messaging/cards'
import { CardTable } from './CardTable'
import { Thread } from './Thread'
import { challenge, challengeNames, mediaLabel, type Challenge } from '../../messaging/media'
import { readDrawing, snapOver } from '../../messaging/drawing'
import { seeGames, wantsYou } from '../alerts'
import { Button, Panel, Sheet } from './common'

export function Games({ room, engine, rounds, active, select, create, view }: {
  room: RoomView
  engine: RoomEngine
  rounds: Map<string, RoomGame>
  active: string | null
  select: (id: string | null) => void
  create: (mode: Challenge) => void
  view: (id: string) => void
}) {
  const close = () => select(null)
  useEffect(() => { if (!active) seeGames(room) }, [active, room])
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
  const ordered = [...rounds.values()].reverse().sort((a, b) => Number(wantsYou(room, b, self)) - Number(wantsYou(room, a, self)))
  const challenges = room.snaps.filter(s => challenge(s.mode)).reverse()
  const section = (done: boolean) => {
    const matches = ordered.filter(r => gameOver(r) === done)
    const creative = challenges.filter(s => snapOver(s, room.notes.get(s.id)) === done)
    if (!matches.length && !creative.length) return null
    return <section className="mb-6">
      <h3 className="mb-1 text-lg font-bold">{done ? 'Finished' : 'Playing now'}</h3>
      {matches.map(r => (
        <button key={r.id} className="mb-2 block w-full rounded-2xl bg-white px-4 py-3 text-left shadow-sm dark:bg-ink-800" onClick={() => select(r.id)}>
          <span className="flex items-center gap-2 font-semibold">{wantsYou(room, r, self) && <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-red-600" />}<span className="truncate">{gameName(r)} · {r.players.map(name).join(' vs ')}</span></span>
          <span className="text-sm text-brand-700 dark:text-brand-100">{status(r)}
          </span>
        </button>
      ))}
      {creative.map(s => (
        <button key={s.id} className="mb-2 block w-full truncate rounded-2xl bg-white px-4 py-3 text-left shadow-sm dark:bg-ink-800" onClick={() => view(s.id)}>
          <span className="block truncate font-semibold">{mediaLabel(s)} · {name(s.from)}</span>
          <span className="text-sm text-brand-700 dark:text-brand-100">{challengeText(s)}</span>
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
  if (!round) return (
    <Panel title="Games">
      {section(false)}
      <h2 className="mb-3 text-lg font-bold">Start a game</h2>
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {(['draw', 'caption', 'hunt'] as const).map((k, i) => (
          <button key={k} className="game-tile" onClick={() => create(k)}>
            <span aria-hidden className="grid size-[60px] place-items-center rounded-xl bg-amber-100 text-3xl dark:bg-amber-500/20">{['🎨', '💬', '🔎'][i]}</span>
            <span>
              <span className="block leading-tight font-semibold">{challengeNames[k]}</span>
              <span className="mt-0.5 block text-xs text-slate-600 dark:text-slate-300">Everyone</span>
            </span>
          </button>
        ))}
        {kinds.map(k => <GameTile key={k} game={k} disabled={busy} onClick={() => void send(invitation(k))} />)}
        {(Object.keys(boardNames) as BoardKind[]).map(k => <GameTile key={k} game={k} disabled={busy} onClick={() => void send(boardInvite(k))} />)}
        {cardKinds.map(k => <GameTile key={k} game={k} disabled={busy} onClick={() => void send(cardInvite(k))} />)}
      </div>
      <Button variant="secondary" className="mb-6 w-full" onClick={() => navigate({ name: 'solo' })}>Play the computer instead</Button>
      {section(true)}
      {error && <p role="alert">Couldn’t start the game. Please try again.</p>}
    </Panel>
  )
  return (
    <Sheet full dark={isCardRound(round) && round.kind === 'teen'} open title={gameName(round)} onClose={close}>
      <div className="text-slate-900 dark:text-slate-100">
        {round && isCardRound(round) ? (
          <>
            <CardTable round={round} self={self} name={name} busy={busy} send={send} seed={id => engine.cardSeed(id)}
              avatar={pub => room.members.find(m => m.pub === pub)} again={() => void send(cardInvite(round.kind))} />
            <div className="flex justify-between font-semibold text-brand-700 dark:text-brand-100">
              <button className="py-3" onClick={() => select('')}>All games</button>
              {round.kind !== 'teen' && !!round.table?.winners.length && <button disabled={busy} onClick={() => void send(cardInvite(round.kind))}>Play again</button>}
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
          null
        )}
        {round && <Thread key={round.id} root={round.id} room={room} engine={engine} />}
        {error && <p role="alert">Couldn’t save your move. Please try again.</p>}
      </div>
    </Sheet>
  )
}

export function Piece({ mark }: { mark: string }) {
  return <span className={`grid size-8 shrink-0 place-items-center rounded-full font-black text-ink-900 ${mark === 'X' ? 'bg-brand-100' : 'bg-rose-300'}`}>{mark}</span>
}

export function Board({ round: r, enabled, play }: { round: Round; enabled: boolean; play: (n: number) => void }) {
  const four = r.kind === 'four'
  const { width, height } = games[r.kind]
  return (
    <div className={`mx-auto grid gap-1 game-board rounded-2xl bg-ink-700 p-2 ${four ? 'grid-cols-7' : 'grid-cols-3'}`}>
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
