import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import { cardGames, joinText, nextRoll, ludoOptions, playText, startText, type CardRound } from '../../messaging/cards'
import { colorOf, HOME, homeCount, startLudo, type LudoStep } from '../../messaging/ludo'
import { Avatar, Button } from './common'
import type { Face } from './TeenTable'

// Shapes as well as colours, so they can be told apart either way.
const colors = [
  { name: 'Green', fill: '#16a34a', dark: '#14803c', mark: '▲' },
  { name: 'Yellow', fill: '#facc15', dark: '#b98a00', mark: '■' },
  { name: 'Blue', fill: '#0ea5e9', dark: '#0369a1', mark: '◆' },
  { name: 'Red', fill: '#ef4444', dark: '#b91c1c', mark: '●' },
]
type Spot = [row: number, col: number]
/** The track for the colour whose yard is top left, starting on its own start square. */
const track: Spot[] = [
  ...[1, 2, 3, 4, 5].map((c): Spot => [6, c]), ...[5, 4, 3, 2, 1, 0].map((r): Spot => [r, 6]), [0, 7],
  ...[0, 1, 2, 3, 4, 5].map((r): Spot => [r, 8]), ...[9, 10, 11, 12, 13, 14].map((c): Spot => [6, c]), [7, 14],
  ...[14, 13, 12, 11, 10, 9].map((c): Spot => [8, c]), ...[9, 10, 11, 12, 13, 14].map((r): Spot => [r, 8]), [14, 7],
  ...[14, 13, 12, 11, 10, 9].map((r): Spot => [r, 6]), ...[5, 4, 3, 2, 1, 0].map((c): Spot => [8, c]), [7, 0], [6, 0],
]
const yard: Spot[] = [[1.4, 1.4], [1.4, 3.6], [3.6, 1.4], [3.6, 3.6]]
const turned = ([r, c]: Spot, quarters: number): Spot => {
  for (let i = 0; i < quarters % 4; i++) [r, c] = [c, 14 - r]
  return [r, c]
}
const spotOf = (at: number, piece: number, quarters: number): Spot =>
  turned(at < 0 ? yard[piece]! : at <= 50 ? track[at]! : at < HOME ? [7, at - 50] : [7, 6.05], quarters)

const pips: Record<number, number[]> = { 1: [4], 2: [2, 6], 3: [2, 4, 6], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] }
function Die({ value, rolling, small }: { value: number; rolling?: boolean; small?: boolean }) {
  return (
    <span className={`ludo-die ${rolling ? 'ludo-rolling' : ''} ${small ? 'size-9 text-[9px]' : 'size-14 text-[14px]'}`}>
      {Array.from({ length: 9 }, (_, i) => <span key={i} className={pips[value]!.includes(i) ? 'rounded-full bg-ink-900' : ''} />)}
    </span>
  )
}
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Ludo. The whole board fits the screen, with your colour at the bottom left. */
export function LudoTable({ round: r, self, name, busy, send, seed, avatar, again, againLabel = 'Play again', solo }: {
  round: CardRound
  self: string
  name: (pub: string) => string
  busy: boolean
  /** Resolves to false when the move couldn't be saved. */
  send: (text: string, parent: string) => void | Promise<boolean>
  seed: (round: string) => string
  avatar?: (pub: string) => Face
  again?: () => void
  againLabel?: string
  solo?: boolean
}) {
  const t = r.table
  const seat = r.players.indexOf(self)
  const tip = r.moves.at(-1) ?? r.id
  const [chosen, setBots] = useState(0)
  const bots = Math.min(chosen, 4 - r.players.length)
  const players = t ? r.players.length : Math.max(2, r.players.length + bots)
  const last = useRef(0)
  const once = (text: string, parent: string) => {
    if (Date.now() - last.current < 350) return
    last.current = Date.now()
    send(text, parent)
  }

  // Play back what happened since this person's last move, then keep up live.
  const log = t?.ludo?.log ?? []
  const [shown, setShown] = useState(() => Math.max(log.findLastIndex(s => s.seat === seat) + 1, log.length - 8, 0))
  const at = Math.min(shown, log.length)
  const settled = at === log.length
  const before = (i: number) => i ? log[i - 1]!.pieces : startLudo(players, r.kind === 'ludo' ? 2 : 4, 0).pieces
  const [moving, setMoving] = useState<number[][]>()
  const [die, setDie] = useState<{ seat: number; value: number; rolling: boolean }>()
  const pieces = moving ?? before(at)
  useEffect(() => {
    const step = log[shown]
    if (!step) {
      setMoving(undefined)
      if (shown > log.length) setShown(log.length) // an older move arrived late and changed the game
      return
    }
    let live = true
    void (async () => {
      const start = before(shown)
      const quick = calm() ? 0 : 1
      if (step.seat !== seat) {
        setDie({ seat: step.seat, value: step.die, rolling: true })
        await pause(420 * quick)
        if (!live) return
        setDie({ seat: step.seat, value: step.die, rolling: false })
        await pause(step.piece === undefined ? 700 : 300)
      }
      for (const place of path(step)) {
        if (!live) return
        setMoving(start.map((p, s) => s === step.seat ? p.map((x, i) => i === step.piece ? place : x) : p))
        await pause(120 * quick)
      }
      if (!live) return
      setMoving(step.pieces)
      await pause(step.sent.length ? 450 * quick : 120 * quick)
      if (!live) return
      setMoving(undefined)
      setShown(shown + 1)
    })()
    return () => { live = false }
  }, [shown, settled]) // eslint-disable-line react-hooks/exhaustive-deps

  // Your own roll: tap the die, see the number, then pick a piece.
  const turn = settled && !!t && !t.winners.length && t.current === seat
  const [rolled, setRolled] = useState<{ n: number; ready: boolean }>()
  const mine = turn && rolled?.n === log.length ? rolled : undefined
  const value = turn ? nextRoll(t) : 0
  const plays = turn && mine?.ready ? ludoOptions(t) : []
  const roll = async () => {
    const n = log.length
    setDie({ seat, value, rolling: true })
    setRolled({ n, ready: false })
    await pause(calm() ? 0 : 500)
    setDie({ seat, value, rolling: false })
    setRolled(now => now?.n === n ? { n, ready: true } : now)
  }
  // Nothing to choose: only one piece can move, both are in the same place, or none can.
  const mover = plays[0]
  const forced = !!mover && mover.action === 'roll' && (mover.piece === undefined ||
    plays.every(p => p.action === 'roll' && pieces[seat]![p.piece!] === pieces[seat]![mover.piece!]))
  const text = mover ? playText(mover) : ''
  const idle = mover?.action === 'roll' && mover.piece === undefined
  const tried = useRef('') // one attempt each, then a button
  const [failed, setFailed] = useState('')
  useEffect(() => {
    if (!forced || busy || tried.current === tip) return
    const timer = setTimeout(async () => {
      tried.current = tip
      if (await send(text, tip) === false) setFailed(tip)
    }, idle ? 1100 : 350)
    return () => clearTimeout(timer)
  }, [forced, busy, text, tip, idle, failed]) // eslint-disable-line react-hooks/exhaustive-deps

  // Pieces can be smaller than a fingertip, so a tap goes to the nearest one that can move.
  const tap = (e: MouseEvent<HTMLElement>) => {
    if (!e.detail || forced || busy || !plays.length) return // keyboards press the piece itself
    e.stopPropagation()
    const near = [...e.currentTarget.querySelectorAll<HTMLElement>('.ludo-choice')].map(el => {
      const box = el.getBoundingClientRect()
      return { piece: Number(el.dataset.piece), away: Math.hypot(box.x + box.width / 2 - e.clientX, box.y + box.height / 2 - e.clientY) }
    }).sort((a, b) => a.away - b.away)[0]
    const play = near && near.away < 32 && plays.find(p => p.action === 'roll' && p.piece === near.piece)
    if (play) once(playText(play), tip)
  }

  const view = 3 - colorOf(Math.max(0, seat), players) + 4 // quarter turns that bring this seat's yard to the bottom left
  const corner = (seatAt: number) => (colorOf(seatAt, players) + view) % 4 // 0 top left, then clockwise
  const who = (i: number) => r.players[i] === undefined ? undefined : name(r.players[i]!)
  const over = settled && !!t?.winners.length
  const playing = settled ? t?.winners.length ? -1 : t?.current ?? -1 : log[at]!.seat
  const badge = (place: number) => {
    const i = Array.from({ length: players }, (_, s) => s).find(s => corner(s) === place)
    return i === undefined ? <span className="flex-1" /> : (
      <Player key={place} name={who(i)} face={r.players[i] === undefined ? undefined : avatar?.(r.players[i]!)} color={colors[colorOf(i, players)]!}
        home={t ? homeCount(pieces[i]!) : 0} of={t ? pieces[i]!.length : 0} active={playing === i} flip={place === 1 || place === 2}
        die={die && die.seat === i && i !== seat && playing === i ? die : undefined} />
    )
  }
  const status = !t ? '' : !settled ? log[at]!.piece === undefined && !die?.rolling ? `${who(log[at]!.seat)} can’t move` : `${who(log[at]!.seat)} rolled`
    : !turn ? `Waiting for ${who(t.current)}` : !mine ? t.ludo!.log.at(-1)?.seat === seat ? 'Roll again' : 'Your turn'
      : !mine.ready ? 'Rolling…' : idle ? value === 6 && t.ludo!.sixes === 2 ? 'Third six in a row. Turn over' : 'No move this time' : forced ? 'Moving…' : 'Tap a piece to move'

  return (
    <>
      <div className="ludo">
        <div className="flex w-full items-center gap-2 px-3">{badge(0)}{badge(1)}</div>
        <div className="ludo-board" role="group" aria-label="Ludo board" onClickCapture={tap}>
          <Squares view={view} players={players} />
          {t && pieces.flatMap((list, s) => list.map((place, i) => {
            const play = plays.find(p => p.action === 'roll' && p.piece === i)
            return <Piece key={s + ':' + i} pieces={pieces} seat={s} index={i} at={place} quarters={colorOf(s, players) + view} color={colors[colorOf(s, players)]!}
              label={`${who(s)}: piece ${i + 1}, ${place < 0 ? 'not out yet' : place === HOME ? 'home' : place + ' of ' + HOME}`}
              move={s === seat && play && !forced && !busy ? () => once(playText(play), tip) : undefined} />
          }))}
          {!t && <Lobby r={r} seat={seat} busy={busy} who={who} bots={bots} setBots={setBots}
            join={() => once(joinText(seed(r.id)), r.id)} start={n => once(startText(r.moves, seed(r.id), n), tip)} />}
        </div>
        <div className="flex w-full items-center gap-2 px-3">
          {badge(3)}
          {turn && <button aria-label={mine ? `You rolled ${value}` : 'Roll'} disabled={!!mine || busy} onClick={() => void roll()}
            className={`shrink-0 rounded-2xl p-1 transition active:scale-95 ${mine ? '' : 'ludo-ready'}`}>
            {mine && die ? <Die value={die.value} rolling={die.rolling} /> : <span className="ludo-roll">Roll</span>}
          </button>}
          {badge(2)}
        </div>
          {over && <div className="absolute inset-0 z-20 grid place-items-center p-5">
            <div className="anim-pop w-full max-w-xs rounded-3xl bg-white p-5 text-center text-ink-900 shadow-2xl">
              <p role="status" className="mb-3 text-xl font-bold">🏆 {who(t.winners[0]!)} won!</p>
              <ol className="mb-4 text-left">{t.out.map((i, place) => (
                <li key={i} className="flex justify-between gap-2 border-t border-slate-200 py-1.5"><span className="truncate font-semibold">{place + 1}. {who(i)}</span>
                  <span>{homeCount(t.ludo!.pieces[i]!)} home</span></li>
              ))}</ol>
              {again && <Button className="w-full" disabled={busy && !solo} onClick={again}>{againLabel}</Button>}
            </div>
          </div>}
        {failed === tip && turn && <Button onClick={() => { tried.current = ''; setFailed('') }}>Try again</Button>}
        {!over && t && <p role="status" className="px-3 text-center text-[15px] font-semibold">{status}</p>}
      </div>
      <details className="mt-3 px-1 text-sm">
        <summary className="min-h-11 cursor-pointer py-2.5 font-semibold">How to play</summary>
        <p className="leading-relaxed">{cardGames[r.kind].rules}</p>
        {!solo && <p className="mt-2 text-xs">Everyone at the table adds to the dice, so nobody can choose a roll. Someone technical could work out what’s coming, so play with people you trust.</p>}
      </details>
    </>
  )
}

function path(s: LudoStep) {
  if (s.piece === undefined) return []
  if (s.from < 0) return [0]
  return Array.from({ length: s.to - s.from }, (_, i) => s.from + i + 1)
}

function Player({ name, face, color, home, of, active, flip, die }: {
  name?: string; face: Face; color: (typeof colors)[number]; home: number; of: number; active: boolean; flip: boolean; die?: { value: number; rolling: boolean }
}) {
  return (
    <div className={`flex min-w-0 flex-1 items-center gap-2 ${flip ? 'flex-row-reverse text-right' : ''}`}>
      <span className="shrink-0 rounded-full p-[3px] transition" style={{ background: color.fill, boxShadow: active ? '0 0 0 4px #fcd34d' : 'none' }}>
        <span className="block rounded-full bg-white"><Avatar emoji={name ? face?.emoji ?? '🙂' : '＋'} color={face?.color ?? '#94a3b8'} size={34} /></span>
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold">{name ?? 'Open seat'}</span>
        <span className="block truncate text-xs text-slate-300"><span style={{ color: color.fill }} aria-hidden>{color.mark}</span> {of ? <>{home}/{of}<span className="max-[359px]:sr-only"> home</span></> : color.name}</span>
      </span>
      {die && <Die small value={die.value} rolling={die.rolling} />}
    </div>
  )
}

function Lobby({ r, seat, busy, who, bots, setBots, join, start }: {
  r: CardRound; seat: number; busy: boolean; who: (i: number) => string | undefined; bots: number; setBots: (n: number) => void; join: () => void; start: (bots: number) => void
}) {
  const alone = r.players.length < 2
  const free = 4 - r.players.length
  return (
    <div className="absolute inset-0 z-20 grid place-items-center p-4">
      <div className="w-full max-w-xs rounded-3xl bg-white p-5 text-center text-ink-900 shadow-2xl">
        <p role="status" className="text-lg font-bold">{alone ? 'Waiting for someone to join' : seat === 0 ? 'Ready to start' : seat > 0 ? `Waiting for ${who(0)} to start` : free ? 'There’s a seat for you' : 'Table full'}</p>
        <p className="mb-4 truncate text-sm text-slate-600">{r.players.map((_, i) => who(i)).join(', ')}</p>
        {seat === 0 && !alone && free > 0 && (
          <div role="radiogroup" aria-label="Computer players" className="mb-4">
            <p className="mb-1 text-sm font-medium">Add computer players</p>
            <div className="flex rounded-xl bg-slate-200 p-1">
              {Array.from({ length: free + 1 }, (_, n) => (
                <button key={n} role="radio" aria-checked={bots === n} onClick={() => setBots(n)}
                  className="min-h-10 flex-1 rounded-lg font-semibold aria-checked:bg-white aria-checked:shadow-sm">{n || 'None'}</button>
              ))}
            </div>
          </div>
        )}
        {seat === 0 ? <Button className="min-h-12 w-full text-lg" disabled={busy || alone} onClick={() => start(bots)}>Start</Button>
          : seat < 0 && free > 0 && <Button className="min-h-12 w-full text-lg" disabled={busy} onClick={join}>Join table</Button>}
      </div>
    </div>
  )
}

function Piece({ pieces, seat, index, at, quarters, color, label, move }: {
  pieces: number[][]; seat: number; index: number; at: number; quarters: number; color: (typeof colors)[number]; label: string; move?: () => void
}) {
  const [row, col] = spotOf(at, index, quarters)
  // Pieces sharing a square shrink and fan out so each stays visible.
  const players = pieces.length
  const view = quarters - colorOf(seat, players)
  const here = pieces.flatMap((list, s) => list.flatMap((p, i) => {
    const [r, c] = spotOf(p, i, colorOf(s, players) + view)
    return Math.abs(r - row) + Math.abs(c - col) < .1 ? [s * 4 + i] : []
  }))
  const n = here.length
  const slot = here.indexOf(seat * 4 + index)
  const shift: [number, number] = n > 4 ? [(Math.floor(slot / 3) - 1) * .3, (slot % 3 - 1) * .3] : n === 1 ? [0, 0] : n === 2 ? [0, slot ? .22 : -.22] : [slot % 4 < 2 ? -.22 : .22, slot % 2 ? .22 : -.22]
  const style = {
    top: `${(row + .5 + shift[0]) / 15 * 100}%`, left: `${(col + .5 + shift[1]) / 15 * 100}%`,
    '--fill': color.fill, '--dark': color.dark, '--scale': n > 4 ? .42 : n > 2 ? .6 : n > 1 ? .72 : 1, zIndex: move ? 10 : 2,
  } as CSSProperties
  const face = <span aria-hidden>{color.mark}</span>
  return move ? <button data-piece={index} aria-label={'Move ' + label.replace(/^[^:]*: /, '')} className="ludo-piece ludo-choice" style={style} onClick={move}>{face}</button>
    : <span role="img" aria-label={label} className="ludo-piece" style={style}>{face}</span>
}

/** The board itself never changes during a game. */
function Squares({ view, players }: { view: number; players: number }) {
  const box = ([r, c]: Spot, size = 1) => ({ x: c, y: r, width: size, height: size })
  return (
    <svg viewBox="0 0 15 15" aria-hidden className="absolute inset-0 h-full w-full">
      <rect width="15" height="15" fill="#fff" />
      {colors.map((c, color) => {
        const q = (color + view) % 4
        const [r, col] = [[0, 0], [0, 9], [9, 9], [9, 0]][q]!
        const used = Array.from({ length: players }, (_, s) => colorOf(s, players)).includes(color)
        return <g key={c.name}>
          <rect x={col} y={r} width="6" height="6" fill={c.fill} opacity={used ? 1 : .35} />
          <rect x={col! + .8} y={r! + .8} width="4.4" height="4.4" rx=".7" fill="#fff" />
          {used && yard.map(y => { const [a, b] = turned(y, q); return <circle key={a + ':' + b} cx={b + .5} cy={a + .5} r=".62" fill={c.fill} opacity=".22" /> })}
        </g>
      })}
      {track.map((spot, i) => {
        const place = turned(spot, view)
        const own = i % 13 === 0 ? colors[i / 13]! : undefined
        const star = i % 13 === 8
        return <g key={i}>
          <rect {...box(place)} fill={own?.fill ?? (star ? '#e2e8f0' : '#fff')} stroke="#94a3b8" strokeWidth=".04" />
          {star && <path transform={`translate(${place[1] + .5} ${place[0] + .5}) scale(.36)`} fill="#64748b" d="M0-1 .29-.35 1-.31.45.13.63.82 0 .43-.63.82-.45.13-1-.31-.29-.35Z" />}
        </g>
      })}
      {colors.map((c, color) => [1, 2, 3, 4, 5].map(n => (
        <rect key={c.name + n} {...box(turned([7, n], color + view))} fill={c.fill} stroke="#ffffff90" strokeWidth=".04" />
      )))}
      {colors.map((c, color) => {
        const corners = ([[6, 6], [9, 6]] as Spot[]).map(([r, col]) => { for (let i = 0; i < (color + view) % 4; i++) [r, col] = [col, 15 - r]; return `${col},${r}` })
        return <polygon key={c.name} points={`${corners.join(' ')} 7.5,7.5`} fill={c.fill} stroke="#fff" strokeWidth=".05" />
      })}
    </svg>
  )
}
