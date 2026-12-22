import { Chess, type Move } from 'chess.js'
import { boardMove, type Position, type Step } from '../protocol/boards'
import { count, meldOf, options, playText, points, rank, source, trick, trickWinner, type Play, type Table } from './cards'
import { finished, gameOver, games, isCardRound, moveText, target, turn, type Round } from './games'
import { choosePiece } from './ludo'
import { soloRound, you, type Level, type Solo } from './solo'

type Random = () => number
const any = <T>(list: T[], random: Random) => list[Math.floor(random() * list.length)]!
/** Highest score wins, ties are broken at random so games differ. */
function best<T>(list: T[], score: (x: T) => number, random: Random): T {
  let top = -Infinity
  let ties: T[] = []
  for (const x of list) {
    const s = score(x)
    if (s > top) { top = s; ties = [x] } else if (s === top) ties.push(x)
  }
  return any(ties, random)
}
/** Easy bots sometimes just pick anything. */
const slips = (level: Level, random: Random) => random() < { Easy: 0.4, Medium: 0.08, Hard: 0 }[level]

/** The computer's next move, or undefined when it isn't its turn. */
export function botMove(s: Solo, random: Random = Math.random): string | undefined {
  const r = soloRound(s)
  if (!r || gameOver(r)) return
  if (isCardRound(r)) return r.players[r.table!.current] === you ? undefined : cardBot(r.table!, s.level, random)
  if ('position' in r) return r.players[r.position.side] === you ? undefined :
    r.kind === 'chess' ? chessBot(s.moves, s.level, random) : checkersBot(r.position, s.level, random)
  return r.players[turn(r)] === you ? undefined : boardBot(r, s.level, random)
}

// ------------------------------------------- Noughts and Crosses, Four in a Row

const lines = new Map<string, number[][]>()
function linesOf(kind: Round['kind']) {
  const known = lines.get(kind)
  if (known) return known
  const { width, height, goal } = games[kind]
  const all: number[][] = []
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++)
    for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [-1, 1]] as const) {
      const ex = x + dx * (goal - 1), ey = y + dy * (goal - 1)
      if (ex < 0 || ex >= width || ey >= height) continue
      all.push(Array.from({ length: goal }, (_, i) => (y + dy * i) * width + x + dx * i))
    }
  lines.set(kind, all)
  return all
}

export function boardBot(r: Round, level: Level, random: Random = Math.random): string {
  const order = r.kind === 'four' ? [3, 2, 4, 1, 5, 0, 6] : [4, 0, 2, 6, 8, 1, 3, 5, 7]
  const open = (cells: string[]) => order.filter(n => { const i = target({ ...r, cells }, n); return i >= 0 && !cells[i] })
  const mine = turn(r) ? 'O' : 'X'
  const all = linesOf(r.kind)
  const goal = games[r.kind].goal
  const evaluate = (cells: string[], me: string) => {
    let score = 0
    for (const line of all) {
      let a = 0, b = 0
      for (const i of line) if (cells[i]) { if (cells[i] === me) a++; else b++ }
      if (a && b) continue
      if (a === goal) return 1000
      if (b === goal) return -1000
      score += a * a - b * b
    }
    return score
  }
  const search = (cells: string[], me: string, depth: number, alpha: number, beta: number): number => {
    const now = evaluate(cells, me)
    if (Math.abs(now) === 1000) return now * (depth + 1)
    const moves = open(cells)
    if (!moves.length) return 0
    if (!depth) return now
    for (const n of moves) {
      const next = [...cells]
      next[target({ ...r, cells }, n)] = me
      alpha = Math.max(alpha, -search(next, me === 'X' ? 'O' : 'X', depth - 1, -beta, -alpha))
      if (alpha >= beta) break
    }
    return alpha
  }
  if (finished(r)) throw Error('Game over')
  const moves = open(r.cells)
  if (slips(level, random)) return moveText(r, any(moves, random))
  const depth = r.kind === 'crosses' ? { Easy: 1, Medium: 2, Hard: 8 }[level] : { Easy: 1, Medium: 3, Hard: 5 }[level]
  return moveText(r, best(moves, n => {
    const next = [...r.cells]
    next[target(r, n)] = mine
    return -search(next, mine === 'X' ? 'O' : 'X', depth, -Infinity, Infinity)
  }, random))
}

// ----------------------------------------------------------------- Checkers

const red = (p: string) => p === p.toUpperCase()
function jumpsOrSteps(cells: string[], side: number, only?: number): Step[] {
  const jumps: Step[] = [], quiet: Step[] = []
  for (let from = 0; from < 64; from++) {
    const p = cells[from]
    if (!p || red(p) === !!side || (only !== undefined && from !== only)) continue
    const row = from >> 3, col = from & 7
    for (const dy of p.toLowerCase() === 'k' ? [-1, 1] : [side ? 1 : -1]) for (const dx of [-1, 1]) {
      const x = col + dx, y = row + dy
      if (x < 0 || x > 7 || y < 0 || y > 7) continue
      const next = y * 8 + x, other = cells[next]
      if (!other) { if (only === undefined) quiet.push({ from, to: next }) }
      else if (red(other) === !!side && x + dx >= 0 && x + dx <= 7 && y + dy >= 0 && y + dy <= 7) {
        const to = next + dy * 8 + dx
        if (!cells[to]) jumps.push({ from, to, capture: true })
      }
    }
  }
  return jumps.length ? jumps : quiet
}
function checkersNext(cells: string[], side: number, m: Step) {
  const next = [...cells]
  const p = next[m.from]!
  const crowned = p.toLowerCase() === 'm' && (m.to < 8 || m.to >= 56)
  next[m.from] = ''
  next[m.to] = crowned ? (side ? 'k' : 'K') : p
  if (!m.capture) return { cells: next, side: 1 - side, moves: undefined }
  next[(m.from + m.to) / 2] = ''
  const more = crowned ? [] : jumpsOrSteps(next, side, m.to).filter(s => s.capture)
  return more.length ? { cells: next, side, moves: more } : { cells: next, side: 1 - side, moves: undefined }
}
export function checkersBot(pos: Position, level: Level, random: Random = Math.random): string {
  const value = (cells: string[], side: number) => {
    let score = 0
    cells.forEach((p, i) => {
      if (!p) return
      const v = p.toLowerCase() === 'k' ? 160 : 100 + (red(p) ? 7 - (i >> 3) : i >> 3) * 2
      score += red(p) === !side ? v : -v
    })
    return score
  }
  const search = (cells: string[], side: number, moves: Step[] | undefined, depth: number, alpha: number, beta: number): number => {
    const list = moves ?? jumpsOrSteps(cells, side)
    if (!list.length) return -10000 - depth
    if (depth <= 0 && !list[0]!.capture) return value(cells, side)
    for (const m of list) {
      const n = checkersNext(cells, side, m)
      const s = n.side === side ? search(n.cells, side, n.moves, depth, alpha, beta) : -search(n.cells, n.side, undefined, depth - 1, -beta, -alpha)
      alpha = Math.max(alpha, s)
      if (alpha >= beta) break
    }
    return alpha
  }
  if (slips(level, random)) return boardMove('checkers', any(pos.legal, random))
  const depth = { Easy: 0, Medium: 2, Hard: 5 }[level]
  return boardMove('checkers', best(pos.legal, m => {
    const n = checkersNext(pos.cells, pos.side, m)
    return n.side === pos.side ? search(n.cells, n.side, n.moves, depth, -Infinity, Infinity) :
      -search(n.cells, n.side, undefined, depth, -Infinity, Infinity)
  }, random))
}

// -------------------------------------------------------------------- Chess

const worth: Record<string, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 }
/** Centre and development, enough to play sensible openings. */
const place = (type: string, i: number, white: boolean) => {
  const row = white ? 7 - (i >> 3) : i >> 3, col = i & 7
  const centre = 3 - Math.max(Math.abs(col - 3.5), Math.abs((i >> 3) - 3.5))
  if (type === 'p') return row * row * 1.5 + (col > 1 && col < 6 ? row * 4 : 0)
  if (type === 'k') return -centre * 12
  if (type === 'q') return centre * 2
  return centre * 10 + (row ? 8 : 0)
}
export function chessBot(texts: string[], level: Level, random: Random = Math.random, budget = 500): string {
  const g = new Chess()
  for (const text of texts) {
    const m = /^🎲 Chess (..)–(..)(?:=(.))?$/.exec(text)!
    g.move({ from: m[1]!, to: m[2]!, promotion: m[3]?.toLowerCase() })
  }
  const text = (m: Move) => '🎲 Chess ' + m.from + '–' + m.to + (m.promotion ? '=' + m.promotion.toUpperCase() : '')
  const moves = g.moves({ verbose: true })
  if (slips(level, random)) return text(any(moves, random))
  const stop = Date.now() + budget
  const value = () => {
    let score = 0
    g.board().forEach((row, y) => row.forEach((p, x) => {
      if (p) score += (worth[p.type]! + place(p.type, y * 8 + x, p.color === 'w')) * (p.color === g.turn() ? 1 : -1)
    }))
    return score
  }
  const gain = (m: Move) => (m.captured ? worth[m.captured]! * 10 - worth[m.piece]! : 0) + (m.promotion ? 9000 : 0)
  let out = false
  let timed = false // the first look always finishes, however slow the phone
  const search = (depth: number, alpha: number, beta: number): number => {
    if (out || (out = timed && Date.now() > stop)) return 0
    const quiet = depth <= 0
    if (depth === 0 && g.isCheckmate()) return -100000
    if (quiet) {
      alpha = Math.max(alpha, value())
      if (alpha >= beta || depth < -3) return alpha
    }
    const list = g.moves({ verbose: true })
    if (!list.length) return g.isCheck() ? -100000 - depth : 0
    if (!quiet && g.isDraw()) return 0
    for (const m of (quiet ? list.filter(m => m.captured || m.promotion) : list).sort((a, b) => gain(b) - gain(a))) {
      g.move(m)
      const s = -search(depth - 1, -beta, -alpha)
      g.undo()
      if (out) return 0
      alpha = Math.max(alpha, s)
      if (alpha >= beta) break
    }
    return alpha
  }
  // Look deeper while there is time, and keep the last level that finished.
  let ranked = moves.map(m => ({ m, s: gain(m) + random() }))
  for (let depth = 0; depth <= { Easy: 0, Medium: 1, Hard: 3 }[level]; depth++) {
    timed = depth > 0
    ranked.sort((a, b) => b.s - a.s)
    const next: typeof ranked = []
    let alpha = -Infinity
    for (const { m } of ranked) {
      g.move(m)
      const s = -search(depth, -Infinity, -alpha + 15) + random() * 10
      g.undo()
      if (out) break
      alpha = Math.max(alpha, s)
      next.push({ m, s })
    }
    if (out) break
    ranked = next
  }
  return text(ranked.reduce((a, b) => (b.s > a.s ? b : a)).m)
}

// ------------------------------------------------------------------- Cards

/** Uses only what a player in that seat could see: its own cards and the table. */
export function cardBot(t: Table, level: Level, random: Random = Math.random): string {
  const plays = options(t)
  if (t.ludo) return playText(plays.find(p => p.action === 'roll' && p.piece === choosePiece(t.ludo!, t.current, p.die))!)
  if (plays.length === 1) return playText(plays[0]!)
  // A slip still draws and discards sensibly enough to finish the game.
  if (slips(level, random)) return playText(any(plays, random))
  const { hand } = t.seats[t.current]!
  const mine = source(t.seats[t.current]!)
  if (t.kind === 'teen') return playText(teenBot(t, hand, plays, level, random))
  if (t.kind === 'rummy') return playText(rummyBot(t, hand, plays, random))
  return playText(best(plays, p => {
    if (p.action !== 'play') return p.action === 'flip' ? 0 : p.action === 'draw' ? -500 : -1000
    const r = rank(p.cards[0]!)
    const size = p.cards.length
    if (count(t.seats[t.current]!) === size) return 10000
    if (t.kind === 'eights') {
      const left = hand.filter(c => !p.cards.includes(c))
      const suit = 'suit' in p && p.suit !== undefined ? p.suit : p.cards[0]! % 4
      return left.filter(c => c % 4 === suit).length * 5 - (r === 5 ? 60 : 0)
    }
    // Twos and tens are worth keeping in Palace, and splitting a set is wasteful.
    const same = mine.filter(c => rank(c) === r).length
    const special = t.kind === 'palace' && (r === 12 || r === 7) ? 40 : 0
    return size * 6 - r * 3 - special - (same - size) * 4
  }, random))
}

function teenBot(t: Table, hand: number[], plays: Play[], level: Level, random: Random): Play {
  const { trump, seen } = t.teen!
  const value = (c: number) => rank(c) - 4 + (c % 4 === trump ? 9 : 0)
  // Trumps: length first, then strength.
  if (trump === undefined) return best(plays, p => p.action === 'trump' ?
    hand.filter(c => c % 4 === p.suit).reduce((sum, c) => sum + 6 + rank(c) - 4, 0) : 0, random)
  // Give back something weak, from a short suit so it can be trumped later.
  if (plays[0]!.action === 'give') return best(plays, p => p.action === 'give' ?
    -value(p.card) * 3 - hand.filter(c => c % 4 === p.card % 4).length : 0, random)
  const table = trick(t)
  // Cards nobody has shown yet that would beat this one.
  const beaters = (c: number) => {
    let n = 0
    for (let x = rank(c) + 1; x <= 11; x++) if (![...hand, ...seen].includes(x * 4 + c % 4)) n++
    return n
  }
  return best(plays, p => {
    if (p.action !== 'play') return 0
    const c = p.cards[0]!
    const cost = value(c)
    if (!table.length) {
      // Lead what can't be beaten, and otherwise something small.
      const sure = level === 'Easy' ? rank(c) === 11 : !beaters(c)
      return sure ? 100 + (c % 4 === trump ? 5 : 0) - cost / 10 : -cost
    }
    if (trickWinner([...table, c], trump) !== table.length) return -cost
    // Last to play: the cheapest card that wins. Second: only if it may hold.
    return table.length === 2 ? 100 - cost : beaters(c) < 2 || c % 4 === trump ? 50 - cost : -cost
  }, random)
}

/** How useful a card is with the rest of the hand: pairs and near runs. */
function links(c: number, cards: number[]) {
  const pip = (x: number) => (rank(x) + 3 - 1) % 13
  return cards.reduce((sum, x) => x === c ? sum : sum + (rank(x) === rank(c) ? 3 :
    x % 4 === c % 4 ? Math.abs(pip(x) - pip(c)) === 1 ? 3 : Math.abs(pip(x) - pip(c)) === 2 ? 1 : 0 : 0), 0)
}
function rummyBot(t: Table, hand: number[], plays: Play[], random: Random): Play {
  const melds = plays.filter(p => p.action === 'meld')
  if (melds.length) return best(melds, p => p.cards.length * 100 + points(p.cards), random)
  const adds = plays.filter(p => p.action === 'add')
  if (adds.length) return best(adds, p => points([p.card]) - links(p.card, hand) * 2, random)
  const pickup = plays.find(p => p.action === 'pickup')
  if (pickup || plays.some(p => p.action === 'draw')) {
    const c = pickup?.card
    const completes = c !== undefined && (t.melds!.some(m => meldOf([...m, c])) ||
      hand.some((a, i) => hand.slice(i + 1).some(b => meldOf([a, b, c]))))
    return completes ? pickup! : { action: 'draw' }
  }
  const discards = plays.filter(p => p.action === 'discard')
  return best(discards, p => points([p.card]) - links(p.card, hand) * 6, random)
}

