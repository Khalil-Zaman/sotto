import { sha256 } from '@noble/hashes/sha2.js'
import { utf8 } from '../crypto/encoding'

/**
 * Ludo rules. Every device replays the same moves, so changing anything here,
 * including how the computer chooses, would change games already being played.
 *
 * A piece's place is its own progress: -1 in the yard, 0 on its start square,
 * up to 50 around the track, 51 to 55 in its home column and 56 home.
 */
export interface LudoStep {
  seat: number
  die: number
  /** Undefined when no piece could move. */
  piece?: number
  from: number
  to: number
  /** Pieces sent back to their yard, as [seat, piece]. */
  sent: [number, number][]
  /** Everything after this step. */
  pieces: number[][]
}
export interface Ludo {
  pieces: number[][]
  log: LudoStep[]
  /** Sixes in a row this turn. */
  sixes: number
  /** The last seats belong to the computer. */
  bots: number
}
export const HOME = 56
const safe = new Set([0, 8, 13, 21, 26, 34, 39, 47])

/** Two players sit opposite each other. */
export const colorOf = (seat: number, players: number) => players === 2 ? seat * 2 : seat
/** Where on the shared track, or undefined in the yard, home column or home. */
const square = (color: number, at: number) => at < 0 || at > 50 ? undefined : (color * 13 + at) % 52
export const isSafe = (color: number, at: number) => at > 50 || at < 0 || safe.has(square(color, at)!)

export const startLudo = (players: number, count: number, bots: number): Ludo => ({
  // In the quick game one piece is already out.
  pieces: Array.from({ length: players }, () => Array.from({ length: count }, (_, i) => count === 2 && !i ? 0 : -1)),
  log: [], sixes: 0, bots,
})

/** The dice come from the seed every player contributed to, so nobody can choose or reroll them. */
export function rollOf(seed: string, n: number) {
  for (let i = 0; ; i++) {
    const byte = sha256(utf8(`sotto/v1/ludo\n${seed}\n${n}\n${i}`)).find(b => b < 252)
    if (byte !== undefined) return byte % 6 + 1
  }
}

/** Pieces that can use this roll. A third six in a row is wasted. */
export function movable(l: Ludo, seat: number, die: number): number[] {
  if (die === 6 && l.sixes === 2) return []
  return l.pieces[seat]!.flatMap((at, i) => (at < 0 ? die === 6 : at + die <= HOME) ? [i] : [])
}

/** Moves one piece, or none. Says whether the same player rolls again. */
export function step(l: Ludo, seat: number, die: number, piece?: number): boolean {
  const players = l.pieces.length
  const pieces = l.pieces.map(p => [...p])
  const sent: [number, number][] = []
  const from = piece === undefined ? -1 : pieces[seat]![piece]!
  const to = piece === undefined ? -1 : from < 0 ? 0 : from + die
  if (piece !== undefined) {
    pieces[seat]![piece] = to
    const color = colorOf(seat, players)
    if (!isSafe(color, to)) pieces.forEach((theirs, s) => theirs.forEach((at, i) => {
      if (s === seat || square(colorOf(s, players), at) !== square(color, to)) return
      theirs[i] = -1
      sent.push([s, i])
    }))
  }
  l.pieces = pieces
  l.log.push(piece === undefined ? { seat, die, from, to, sent, pieces } : { seat, die, piece, from, to, sent, pieces })
  const third = die === 6 && l.sixes === 2
  const again = !third && (die === 6 || sent.length > 0 || (piece !== undefined && to === HOME))
  l.sixes = again && die === 6 ? l.sixes + 1 : 0
  return again
}

export const homeCount = (pieces: number[]) => pieces.filter(at => at === HOME).length

/** How many opposing pieces could land here with one roll. */
function threats(l: Ludo, seat: number, at: number) {
  const players = l.pieces.length
  const color = colorOf(seat, players)
  if (isSafe(color, at)) return 0
  const here = square(color, at)!
  return l.pieces.reduce((n, theirs, s) => s === seat ? n : n + theirs.filter(p => {
    for (let die = 1; die <= 6; die++) if (p >= 0 && p + die <= 50 && square(colorOf(s, players), p + die) === here) return true
    return false
  }).length, 0)
}

/** The computer's choice: capture, get home, get out, get safe, then the piece furthest along. */
export function choosePiece(l: Ludo, seat: number, die: number): number | undefined {
  const players = l.pieces.length
  const color = colorOf(seat, players)
  let best: number | undefined
  let top = -Infinity
  for (const piece of movable(l, seat, die)) {
    const from = l.pieces[seat]![piece]!
    const to = from < 0 ? 0 : from + die
    let score = to / 10
    if (!isSafe(color, to)) l.pieces.forEach((theirs, s) => theirs.forEach(at => {
      if (s !== seat && square(colorOf(s, players), at) === square(color, to)) score += 60 + at
    }))
    if (to === HOME) score += 50
    if (from < 0) score += 45
    if (to > 50 && from <= 50) score += 20
    if (isSafe(color, to) && to <= 50) score += 12
    score += (threats(l, seat, from) - threats(l, seat, to)) * (10 + from / 2)
    if (score > top) { top = score; best = piece }
  }
  return best
}

const names = ['Amber', 'Basil', 'Cleo']
export const computers = names.map((_, i) => 'bot' + (i + 1))
/** Seats played by the computer. Real players are named by their public key. */
export const botName = (pub: string) => names[computers.indexOf(pub)]
