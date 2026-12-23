import { useEffect, useMemo, useState } from 'react'
import { botMove } from '../../messaging/bots'
import { canPlay, finished, gameOver, gameStatus, isCardRound, moveText, games, type RoomGame } from '../../messaging/games'
import { handDone, isLudo } from '../../messaging/cards'
import { isSolo, levels, soloName, soloRound, you, type Level, type Solo, type SoloGame } from '../../messaging/solo'
import { BackIcon } from '../components/icons'
import { CardTable } from '../components/CardTable'
import { Board, Piece } from '../components/Games'
import { allGames, findGames, isChallenge } from '../gameSearch'
import { botName } from '../../messaging/ludo'
import { GameSearch } from '../components/GameSearch'
import { botFace, fullTable, GameTile } from '../components/GameTile'
import { GATHER } from '../components/teen/Stage'
import { StrategyBoard } from '../components/StrategyBoard'
import { Button, IconButton, TopBar } from '../components/common'
import { goBack, navigate } from '../router'

const list = allGames.filter((g): g is SoloGame => !isChallenge(g))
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

/** The saved game, if it's part way through. */
function playing(game: SoloGame) {
  const saved = load(game)
  const round = saved?.moves.length ? soloRound(saved) : undefined
  return round && !gameOver(round) ? round : undefined
}
const lastLudo = 'sotto.solo-ludo'
/** Quick and Classic share a tile: open the last one played, or whichever is unfinished. */
function whichLudo(): SoloGame {
  const [last, other]: SoloGame[] = localStorage.getItem(lastLudo) === 'ludoClassic' ? ['ludoClassic', 'ludo'] : ['ludo', 'ludoClassic']
  return !playing(last!) && playing(other!) ? other! : last!
}

export function SoloScreen({ game }: { game?: SoloGame }) {
  const [query, setQuery] = useState('')
  const found = findGames(list, query)
  return (
    <div className="h-app flex flex-col bg-slate-50 text-slate-900 dark:bg-ink-900 dark:text-slate-100">
      <TopBar>
        <IconButton label="Back" onClick={() => goBack(game ? { name: 'solo' } : undefined)}><BackIcon /></IconButton>
        <h1 className="flex-1 truncate px-1 text-lg font-semibold">{game ? soloName(game) : 'Play the computer'}</h1>
      </TopBar>
      <main className="pl-safe pr-safe pb-safe flex-1 overflow-y-auto">
        <div className={`mx-auto px-3 ${game && fullTable(game) ? 'pb-4' : 'py-4'} ${game ? 'max-w-2xl' : 'max-w-md'}`}>
          {game ? <Play game={game} /> : <><GameSearch value={query} change={setQuery} />{!found.length && <p>No game called “{query.trim()}”.</p>}<div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{found.map(tile => {
            const g = tile === 'ludo' ? whichLudo() : tile
            const round = playing(g)
            return <GameTile key={tile} solo game={tile} note={round ? 'Continue' : undefined}
              onClick={() => navigate({ name: 'solo', game: g })} />
          })}</div></>}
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
  const ludo = isLudo(game)
  const bots = round.players.length - 1
  const name = (pub: string) => pub === you ? 'You' : teen || ludo ? botName(pub)! : bots > 1 ? 'Computer ' + pub.slice(3) : 'Computer'
  const waiting = !over && mover(round) !== you
  useEffect(() => localStorage.setItem(key(game), JSON.stringify(solo)), [game, solo])
  useEffect(() => { if (isLudo(game)) localStorage.setItem(lastLudo, game) }, [game])
  useEffect(() => {
    if (!waiting || (table && handDone(table))) return // the score waits for a tap
    // A short pause so each move can be followed, and longer while cards are being dealt.
    const g = table?.teen
    const dealing = !g ? 0 : g.trump === undefined ? GATHER + 1900 : g.swaps.length || !g.seen.length ? 2000 : table.pile.length === 3 ? 1750 : 0
    const timer = setTimeout(() => setSolo(s => {
      const move = botMove(s)
      return move ? { ...s, moves: [...s.moves, move] } : s
    }), dealing || (table && /^Flipped|Took the pile|burned/i.test(table.last) ? 2500 : table ? 900 : 500))
    return () => clearTimeout(timer)
  }, [waiting, solo, table])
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
      {!teen && !ludo && difficulty}
      {isCardRound(round) ? (
        <CardTable key={solo.seed} round={round} self={you} name={name} busy={waiting} send={send} seed={() => ''} solo
          avatar={botFace} again={again} />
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
      {ludo && <div role="radiogroup" aria-label="Pieces" className="my-4 flex rounded-xl bg-slate-200 p-1 dark:bg-ink-700">
        {([['ludo', 'Quick · 2 pieces'], ['ludoClassic', 'Classic · 4 pieces']] as const).map(([kind, label]) => (
          <button key={kind} role="radio" aria-checked={game === kind} onClick={() => navigate({ name: 'solo', game: kind }, { replace: true })}
            className="min-h-10 flex-1 rounded-lg text-sm font-semibold aria-checked:bg-white aria-checked:shadow-sm dark:aria-checked:bg-brand-700">{label}</button>
        ))}
      </div>}
      <div className="mt-4">
        {over && (teen || ludo) ? null : over ? <Button className="w-full" onClick={again}>Play again</Button> : !round.moves.length ? null : confirm ? (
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
