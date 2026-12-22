import { useEffect, useMemo, useState } from 'react'
import { botMove } from '../../messaging/bots'
import { canPlay, finished, gameOver, gameStatus, isCardRound, moveText, games, type RoomGame } from '../../messaging/games'
import { cardKinds, handDone } from '../../messaging/cards'
import { isSolo, levels, soloName, soloRound, you, type Level, type Solo, type SoloGame } from '../../messaging/solo'
import { BackIcon } from '../components/icons'
import { CardTable } from '../components/CardTable'
import { Board, Piece } from '../components/Games'
import { GameTile } from '../components/GameTile'
import { StrategyBoard } from '../components/StrategyBoard'
import { Button, IconButton, TopBar } from '../components/common'
import { goBack, navigate } from '../router'

const list: SoloGame[] = ['chess', 'checkers', 'four', 'crosses', ...cardKinds]
const key = (game: SoloGame) => 'sotto.solo.' + game
const levelKey = 'sotto.solo-level'

function load(game: SoloGame): Solo | undefined {
  try {
    const s: unknown = JSON.parse(localStorage.getItem(key(game)) ?? 'null')
    return isSolo(s) && s.game === game ? s : undefined
  } catch { return undefined }
}
const fresh = (game: SoloGame, level: Level, botStarts = false): Solo =>
  ({ game, level, botStarts, moves: [], seed: crypto.randomUUID() })
const savedLevel = () => levels.find(l => l === localStorage.getItem(levelKey)) ?? 'Medium'

export function SoloScreen({ game }: { game?: SoloGame }) {
  return (
    <div className="h-app flex flex-col bg-slate-50 text-slate-900 dark:bg-ink-900 dark:text-slate-100">
      <TopBar>
        <IconButton label="Back" onClick={() => goBack(game ? { name: 'solo' } : undefined)}><BackIcon /></IconButton>
        <h1 className="flex-1 truncate px-1 text-lg font-semibold">{game ? soloName(game) : 'Play the computer'}</h1>
      </TopBar>
      <main className="pl-safe pr-safe pb-safe flex-1 overflow-y-auto">
        <div className={`mx-auto px-3 ${game === 'teen' ? 'pb-4' : 'py-4'} ${game ? 'max-w-2xl' : 'max-w-md'}`}>
          {game ? <Play game={game} /> : <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{list.map(g => {
            const saved = load(g)
            const round = saved?.moves.length ? soloRound(saved) : undefined
            return <GameTile key={g} solo game={g} note={round && !gameOver(round) ? 'Continue' : undefined}
              onClick={() => navigate({ name: 'solo', game: g })} />
          })}</div>}
        </div>
      </main>
    </div>
  )
}

function Play({ game }: { game: SoloGame }) {
  const [solo, setSolo] = useState(() => load(game) ?? fresh(game, savedLevel()))
  const round = useMemo(() => soloRound(solo)!, [solo])
  const over = gameOver(round)
  const table = isCardRound(round) ? round.table : undefined
  const teen = game === 'teen'
  const bots = round.players.length - 1
  const name = (pub: string) => pub === you ? 'You' : teen ? ['Amber', 'Basil'][Number(pub.slice(3)) - 1]! : bots > 1 ? 'Computer ' + pub.slice(3) : 'Computer'
  const waiting = !over && mover(round) !== you
  useEffect(() => localStorage.setItem(key(game), JSON.stringify(solo)), [game, solo])
  useEffect(() => {
    if (!waiting || (table && handDone(table))) return // the score waits for a tap
    // A short pause so each move can be followed.
    const timer = setTimeout(() => setSolo(s => {
      const move = botMove(s)
      return move ? { ...s, moves: [...s.moves, move] } : s
    }), table?.pile.length === 3 && teen ? 1600 : table ? 900 : 500)
    return () => clearTimeout(timer)
  }, [waiting, solo, table, teen])
  const send = (text: string) => setSolo(s => {
    const next = { ...s, moves: [...s.moves, text] }
    return soloRound(next) ? next : s
  })
  const [confirm, setConfirm] = useState(false)
  const again = () => {
    setConfirm(false)
    setSolo(s => fresh(game, s.level, over && !isCardRound(round) ? !s.botStarts : s.botStarts))
  }
  const difficulty = (
      <div role="radiogroup" aria-label="Difficulty" className="mb-4 flex rounded-xl bg-slate-200 p-1 dark:bg-ink-700">
        {levels.map(level => (
          <button key={level} role="radio" aria-checked={solo.level === level}
            className="min-h-10 flex-1 rounded-lg text-sm font-semibold aria-checked:bg-white aria-checked:shadow-sm dark:aria-checked:bg-brand-700"
            onClick={() => { localStorage.setItem(levelKey, level); setSolo(s => ({ ...s, level })) }}>{level}</button>
        ))}
      </div>
  )
  return (
    <>
      {!teen && difficulty}
      {isCardRound(round) ? (
        <CardTable round={round} self={you} name={name} busy={waiting} send={send} seed={() => ''} solo
          avatar={pub => pub === you ? undefined : { emoji: pub === 'bot1' ? '🦊' : '🐼', color: pub === 'bot1' ? '#f59e0b' : '#38bdf8' }} again={again} />
      ) : 'position' in round ? (
        <StrategyBoard key={solo.seed + round.moves.length} round={round} self={you} name={name} busy={waiting} send={send} />
      ) : (
        <>
          <div className="flex gap-3 text-sm font-semibold">
            {['X', 'O'].map((mark, i) => (
              <span key={mark} className="flex min-w-0 flex-1 items-center gap-2"><Piece mark={mark} />{name(round.players[i]!)}</span>
            ))}
          </div>
          <p role="status" className="my-3 text-center text-lg font-bold">{gameStatus(round, you, name)}</p>
          <Board round={round} enabled={!finished(round) && canPlay(round, you)} play={n => send(moveText(round, n))} />
          <p className="my-3 text-center text-sm text-slate-600 dark:text-slate-300">Line up {games[round.kind].goal === 4 ? 'four' : 'three'} to win.</p>
        </>
      )}
      {teen && difficulty}
      <div className="mt-4">
        {over && teen ? null : over ? <Button className="w-full" onClick={again}>Play again</Button> : !round.moves.length ? null : confirm ? (
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm">Give up this game?</span>
            <span className="flex gap-2">
              <Button variant="secondary" onClick={() => setConfirm(false)}>Keep playing</Button>
              <Button onClick={again}>New game</Button>
            </span>
          </div>
        ) : <Button variant="secondary" className="w-full" onClick={() => setConfirm(true)}>New game</Button>}
      </div>
    </>
  )
}

function mover(r: RoomGame) {
  if (isCardRound(r)) return r.players[r.table!.current]
  return r.players['position' in r ? r.position.side : r.moves.length % 2]
}
