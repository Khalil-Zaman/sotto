import { useEffect, useState } from 'react'
import type { RoomEngine } from '../../messaging/engine'
import type { RoomView } from '../../messaging/view'
import { boardNames, type BoardKind } from '../../protocol/boards'
import { navigate } from '../router'
import { botFace, fullTable, GameTile } from './GameTile'
import { StrategyBoard } from './StrategyBoard'
import { boardInvite, games, invitation, type Kind, gameName, isCardRound, type RoomGame, gameStatus, gameOver, canEnd, canPlay, target, finished, moveText, type Round } from '../../messaging/games'
import { cardGames, cardInvite, endText, isLudo, type CardKind } from '../../messaging/cards'
import { botName } from '../../messaging/ludo'
import { allGames, findGames, isChallenge, type AnyGame } from '../gameSearch'
import { GameSearch } from './GameSearch'
import { CardTable } from './CardTable'
import { Thread } from './Thread'
import { challenge, challengeNames, mediaLabel, type Challenge } from '../../messaging/media'
import { readDrawing, snapOver } from '../../messaging/drawing'
import { otherGame, seeGames, stale, wantsYou } from '../alerts'
import { Button, Panel, Sheet } from './common'
import { InviteSheet } from './sheets'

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
  const [query, setQuery] = useState('')
  const [more, setMore] = useState(false)
  const [ludo, setLudo] = useState(false)
  const [all, setAll] = useState(false)
  const [short, setShort] = useState<CardKind>()
  const [inviting, setInviting] = useState(false)
  const [error, setError] = useState(false)
  const self = room.members.find(m => m.isSelf)!.pub
  const name = (pub: string) => pub === self ? 'You' : botName(pub) ?? room.members.find(m => m.pub === pub)?.name ?? 'Someone'
  const round = rounds.get(active ?? '')
  const send = async (text: string, parent?: string) => {
    if (busy) return false
    setBusy(true)
    setError(false)
    try {
      const event = await engine.sendChat(text, parent)
      if (!parent) {
        setQuery('')
        select(event.id)
      }
      return true
    } catch {
      setError(true)
      return false
    } finally {
      setBusy(false)
    }
  }
  const status = (r: RoomGame) => gameStatus(r, self, name)
  const ordered = [...rounds.values()].reverse().sort((a, b) => Number(wantsYou(room, b, self)) - Number(wantsYou(room, a, self)))
  const other = round && otherGame(room, round, self)
  // Someone may already have started the next one. Two would leave both waiting.
  const again = (invite: string) => other ? select(other.id) : void send(invite)
  const starter = other && !other.players.includes(self) ? name(other.players[0]!) : undefined
  const againLabel = starter ? 'Join ' + starter : 'Play again'
  const challenges = room.snaps.filter(s => challenge(s.mode)).reverse()
  const section = (done: boolean) => {
    const matches = ordered.filter(r => (gameOver(r) || stale(room, r)) === done)
    const creative = challenges.filter(s => (snapOver(s, room.notes.get(s.id)) ||
      Math.max(s.ts, room.notes.get(s.id)?.at(-1)?.ts ?? 0) + 7 * 86400_000 < Date.now()) === done)
    if (!matches.length && !creative.length) return null
    const rows = [
      ...matches.map(r => (
        <button key={r.id} className="mb-2 block w-full rounded-2xl bg-white px-4 py-3 text-left shadow-sm dark:bg-ink-800" onClick={() => select(r.id)}>
          <span className="flex items-center gap-2 font-semibold">{wantsYou(room, r, self) && <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-red-600" />}<span className="truncate">{gameName(r)} · {r.players.map(name).join(' vs ')}</span></span>
          <span className="text-sm text-brand-700 dark:text-brand-100">{status(r)}
          </span>
        </button>
      )),
      ...creative.map(s => (
        <button key={s.id} className="mb-2 block w-full truncate rounded-2xl bg-white px-4 py-3 text-left shadow-sm dark:bg-ink-800" onClick={() => view(s.id)}>
          <span className="block truncate font-semibold">{mediaLabel(s)} · {name(s.from)}</span>
          <span className="text-sm text-brand-700 dark:text-brand-100">{challengeText(s)}</span>
        </button>
      )),
    ]
    if (done) return <details className="mb-6">
      <summary className="min-h-11 cursor-pointer py-2 font-semibold">Earlier games · {rows.length}</summary>
      {rows}
    </details>
    return <section className="mb-6">
      <h2 className="mb-2 text-lg font-bold">Playing now</h2>
      {more ? rows : rows.slice(0, 3)}
      {rows.length > 3 && <button className="min-h-11 font-semibold text-brand-700 dark:text-brand-100" onClick={() => setMore(!more)}>{more ? 'Show fewer' : `Show all ${rows.length}`}</button>}
    </section>
  }
  const challengeText = (s: RoomView['snaps'][number]) => {
    const d = readDrawing(s, room.notes.get(s.id) ?? [])
    if (!d) return s.caption || 'Open challenge'
    if (d.over) return d.winner ? name(d.winner) + ' guessed ' + (d.word ?? 'it') : 'It was ' + d.word
    return s.from === self ? 'Waiting for guesses' : 'Your guess · ' + d.letters.join(' + ') + ' letters'
  }
  const here = room.members.filter(m => !m.inactive).length
  const start = (g: AnyGame) => {
    if (isChallenge(g)) {
      setQuery('')
      return create(g)
    }
    if (Object.hasOwn(cardGames, g) && (g === 'teen' ? 2 : cardGames[g as CardKind].min) > here) return setShort(g as CardKind)
    if (g === 'ludo') return setLudo(true)
    void send(Object.hasOwn(cardGames, g) ? cardInvite(g as CardKind) : Object.hasOwn(boardNames, g) ? boardInvite(g as BoardKind) : invitation(g as Kind))
  }
  const matches = findGames(allGames, query)
  const found = query.trim() || all ? matches : matches.slice(0, 6)
  if (!round) return (
    <Panel title="Games">
      <GameSearch value={query} change={setQuery} />
      {!query.trim() && section(false)}
      <h2 className="mb-3 text-lg font-bold">{query.trim() ? 'Results' : 'Start a game'}</h2>
      {found.length > 0 ? <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {found.map(g => isChallenge(g) ? (
          <button key={g} className="game-tile" onClick={() => start(g)}>
            <span aria-hidden className="grid size-[60px] place-items-center rounded-xl bg-amber-100 text-3xl dark:bg-amber-500/20">{{ draw: '🎨', caption: '💬', hunt: '🔎' }[g]}</span>
            <span>
              <span className="block leading-tight font-semibold">{challengeNames[g]}</span>
              <span className="mt-0.5 block text-xs text-slate-600 dark:text-slate-300">Everyone</span>
            </span>
          </button>
        ) : <GameTile key={g} game={g} disabled={busy} onClick={() => start(g)} />)}
      </div> : <p className="mb-6 text-slate-600 dark:text-slate-300">No game called “{query.trim()}”.</p>}
      {!query.trim() && <>
        {!all && <Button variant="secondary" className="mb-3 w-full" onClick={() => setAll(true)}>Show all {allGames.length} games</Button>}
        <Button variant="secondary" className="mb-6 w-full" onClick={() => navigate({ name: 'solo' })}>Play the computer instead</Button>
        {section(true)}
      </>}
      {error && <p role="alert">Couldn’t start the game. Please try again.</p>}
      <Sheet open={!!short} onClose={() => setShort(undefined)} title={short ? `${cardGames[short].name} needs ${cardGames[short].min} people` : ''}>
        {short && <div className="grid gap-3">
          <p>{here === 1 ? 'Only you are in this chat so far.' : `This chat has ${here}.`} Invite someone else, or play the computer.</p>
          <Button onClick={() => navigate({ name: 'solo', game: short })}>Play the computer</Button>
          <Button variant="secondary" disabled={busy} onClick={() => { setShort(undefined); void send(cardInvite(short)) }}>Start anyway</Button>
        </div>}
      </Sheet>
      <Sheet open={ludo} onClose={() => setLudo(false)} title="Ludo">
        <div className="grid gap-3">
          {([['ludo', 'Quick', '2 pieces each, and one is already out'], ['ludoClassic', 'Classic', '4 pieces each. Takes much longer']] as const).map(([kind, title, hint]) => (
            <button key={kind} disabled={busy} onClick={() => { setLudo(false); void send(cardInvite(kind)) }}
              className="rounded-2xl bg-slate-100 px-4 py-4 text-left text-slate-900 dark:bg-ink-700 dark:text-white">
              <span className="block text-lg font-bold">{title}</span><span className="text-sm">{hint}</span>
            </button>
          ))}
        </div>
      </Sheet>
    </Panel>
  )
  // Teen Do Paanch fills the screen, so everything else opens from its menu.
  const teen = isCardRound(round) && round.kind === 'teen' && !round.ended
  const ending = canEnd(round, self) && <EndGame key={'end' + (round.moves.at(-1) ?? round.id)} busy={busy} end={() => void send(endText, round.moves.at(-1) ?? round.id)} />
  const thread = <Thread key={round.id} root={round.id} room={room} engine={engine} playing={isCardRound(round) && !isLudo(round.kind) && !gameOver(round)} />
  return (
    <>
    <Sheet full dark={isCardRound(round) && fullTable(round.kind) && !round.ended} open title={gameName(round)} onClose={close}>
      <div className="text-slate-900 dark:text-slate-100">
        {starter && !(isCardRound(round) && round.table && fullTable(round.kind)) && <div role="status" className="mb-3 flex items-center gap-3 rounded-xl bg-amber-100 px-3 py-2 text-amber-900">
          <span className="min-w-0 flex-1 font-semibold">{gameOver(round) ? `${starter} started another game.` : `${starter} already started one.`}</span>
          <Button onClick={() => select(other!.id)}>Join</Button>
        </div>}
        {round.ended ? <div className="py-10 text-center">
          <p role="status" className="mb-6 text-xl font-bold">{status(round)}</p>
          <div className="mx-auto grid max-w-xs gap-3">
            <Button disabled={busy} onClick={() => again(isCardRound(round) ? cardInvite(round.kind) : 'position' in round ? boardInvite(round.kind) : invitation(round.kind))}>{againLabel}</Button>
            <Button variant="secondary" onClick={() => select('')}>All games</Button>
          </div>
        </div> : round && isCardRound(round) ? (
          <>
            <CardTable round={round} self={self} name={name} busy={busy} send={send} seed={id => engine.cardSeed(id)}
              avatar={pub => botFace(pub) ?? room.members.find(m => m.pub === pub)} again={() => again(cardInvite(round.kind))} againLabel={againLabel}
              invite={() => setInviting(true)} chat={{ count: room.notes.get(round.id)?.filter(n => n.from !== self).length ?? 0, body: thread }}
              menu={<>
                {starter && <Button data-done onClick={() => select(other!.id)}>Join {starter}’s new game</Button>}
                <Button data-done variant="secondary" onClick={() => select('')}>All games</Button>
                {ending}
              </>} />
            {round.kind !== 'teen' && <div className="flex justify-between font-semibold text-brand-700 dark:text-brand-100">
              <button className="py-3" onClick={() => select('')}>All games</button>
              {!fullTable(round.kind) && !!round.table?.winners.length && <button disabled={busy} onClick={() => again(cardInvite(round.kind))}>{againLabel}</button>}
            </div>}
          </>
        ) : round && 'position' in round ? (
          <>
            <StrategyBoard key={round.moves.at(-1) ?? round.id} round={round} self={self} name={name}
              busy={busy} send={text => void send(text, round.moves.at(-1) ?? round.id)} />
            <div className="flex justify-between font-semibold text-brand-700 dark:text-brand-100">
              <button className="py-3" onClick={() => select('')}>All games</button>
              {gameOver(round) && <button disabled={busy} onClick={() => again(boardInvite(round.kind))}>{againLabel}</button>}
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
              {finished(round) && <button disabled={busy} onClick={() => again(invitation(round.kind))}>{againLabel}</button>}
            </div>
          </>
        ) : (
          null
        )}
        {!teen && ending}
        {!teen && thread}
        {error && <p role="alert" className={teen ? 'fixed inset-x-4 bottom-4 z-50 rounded-xl bg-amber-100 p-3 text-center font-semibold text-amber-900' : ''}>Couldn’t save your move. Please try again.</p>}
      </div>
    </Sheet>
    <InviteSheet roomId={room.id} open={inviting} onClose={() => setInviting(false)} />
    </>
  )
}

/** For a game nobody will finish. It ends for everyone, so it takes two taps. */
function EndGame({ busy, end }: { busy: boolean; end: () => void }) {
  const [sure, setSure] = useState(false)
  return sure ? <div className="pb-3">
    <p className="mb-2">End this game for everyone?</p>
    <span className="flex gap-2">
      <Button className="flex-1" variant="secondary" onClick={() => setSure(false)}>Keep playing</Button>
      <Button className="flex-1" disabled={busy} onClick={end}>End it</Button>
    </span>
  </div> : <button className="min-h-11 text-sm font-semibold text-slate-600 dark:text-slate-300" onClick={() => setSure(true)}>End game</button>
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
                ${r.winning.includes(j) ? 'ring-2 ring-amber-300 ring-inset' : j === r.last ? 'ring-2 ring-white ring-inset' : ''}`}>{mark}</span>
            })}
          </button>
        )
      })}
    </div>
  )
}
