/** Rules for the two 8×8 games. Only an exact legal move can advance replay.
 * Coordinates always run a8..h1, regardless of which seat is viewing the board.
 */
import { Chess, SQUARES } from 'chess.js'

export const boardNames = { chess: 'Chess', checkers: 'Checkers' }
export type BoardKind = keyof typeof boardNames
export type Step = { from: number; to: number; promotion?: string; capture?: boolean }
export type Result = { winner?: number; reason: string }
export interface Position {
  cells: string[]
  side: number
  legal: Step[]
  last?: Step
  result?: Result
  check?: number
  forced?: number
}
export const square = (i: number) => SQUARES[i]!
export const boardMove = (kind: BoardKind, step: Step) =>
  '🎲 ' + boardNames[kind] + ' ' + square(step.from) + '–' + square(step.to) +
    (step.promotion ? '=' + step.promotion.toUpperCase() : '')
export const resignText = '🎲 Resigned'

export class ChessReplay {
  private game = new Chess()
  private last?: Step
  result?: Result
  get side() { return this.game.turn() === 'w' ? 0 : 1 }

  play(text: string) {
    const match = /^🎲 Chess ([a-h][1-8])–([a-h][1-8])(?:=([QRBN]))?$/.exec(text)
    if (!match || this.result) return false
    const from = match[1]!, to = match[2]!, promotion = match[3]?.toLowerCase()
    const step = { from: SQUARES.findIndex(s => s === from), to: SQUARES.findIndex(s => s === to), promotion }
    const g = this.game
    const promotes = g.get(square(step.from))?.type === 'p' && (to[1] === '8' || to[1] === '1')
    if (promotes !== !!promotion || boardMove('chess', step) !== text) return false
    try { g.move({ from, to, promotion }) } catch { return false }
    this.last = step
    if (g.isCheckmate()) this.result = { winner: 1 - this.side, reason: 'Checkmate' }
    else if (g.isStalemate()) this.result = { reason: 'Stalemate' }
    else if (g.isInsufficientMaterial()) this.result = { reason: 'Insufficient material' }
    else if (g.isThreefoldRepetition()) this.result = { reason: 'Threefold repetition' }
    else if (g.isDrawByFiftyMoves()) this.result = { reason: 'Fifty moves' }
    return true
  }

  position(): Position {
    const g = this.game
    const cells = SQUARES.map(s => {
      const p = g.get(s)
      return !p ? '' : p.color === 'w' ? p.type.toUpperCase() : p.type
    })
    const legal = this.result ? [] : g.moves({ verbose: true }).map(m => ({
      from: SQUARES.indexOf(m.from), to: SQUARES.indexOf(m.to), promotion: m.promotion, capture: !!m.captured,
    }))
    const check = g.isCheck() ? cells.indexOf(this.side ? 'k' : 'K') : undefined
    return { cells, side: this.side, last: this.last, result: this.result, legal, check }
  }
}

// American checkers. Uppercase pieces start at the bottom. Men move and
// capture forward. A jump must continue with the same piece until crowning.
const owner = (piece: string) => piece === piece.toUpperCase() ? 0 : 1
function steps(cells: string[], side: number, forced?: number) {
  const jumps: Step[] = [], quiet: Step[] = []
  cells.forEach((p, from) => {
    if (!p || owner(p) !== side || (forced !== undefined && from !== forced)) return
    const row = Math.floor(from / 8), col = from % 8
    for (const dy of p.toLowerCase() === 'k' ? [-1, 1] : [side ? 1 : -1]) {
      for (const dx of [-1, 1]) {
        if (col + dx < 0 || col + dx > 7 || row + dy < 0 || row + dy > 7) continue
        const next = from + dy * 8 + dx
        const other = cells[next]!
        if (!other) {
          if (forced === undefined) quiet.push({ from, to: next })
        } else if (owner(other) !== side && col + 2 * dx >= 0 && col + 2 * dx <= 7) {
          const to = next + dy * 8 + dx
          if (cells[to] === '') jumps.push({ from, to, capture: true })
        }
      }
    }
  })
  return jumps.length ? jumps : quiet
}

export class CheckersReplay {
  private forced?: number
  private last?: Step
  private quiet = 0
  private repeats = new Map<string, number>()
  result?: Result
  private legal: Step[]

  constructor(private cells: string[] = Array.from({ length: 64 }, (_, i) =>
    (Math.floor(i / 8) + i) % 2 ? i < 24 ? 'm' : i >= 40 ? 'M' : '' : ''), public side = 0) {
    this.legal = steps(cells, side)
    this.repeats.set(this.key(), 1)
  }

  private key() { return this.side + this.cells.map(p => p || '.').join('') }

  play(text: string) {
    if (this.result) return false
    const step = this.legal.find(s => boardMove('checkers', s) === text)
    if (!step) return false
    this.last = step
    const { from, to, capture } = step
    const p = this.cells[from]!
    const crown = p.toLowerCase() === 'm' && (to < 8 || to >= 56)
    this.cells[from] = ''
    this.cells[to] = crown ? (this.side ? 'k' : 'K') : p
    this.quiet = capture || p.toLowerCase() === 'm' ? 0 : this.quiet + 1
    if (capture) {
      this.cells[(from + to) / 2] = ''
      if (!crown) {
        const more = steps(this.cells, this.side, to)
        if (more.length) {
          this.forced = to
          this.legal = more
          return true
        }
      }
    }
    this.forced = undefined
    this.side = 1 - this.side
    this.legal = steps(this.cells, this.side)
    const key = this.key(), count = (this.repeats.get(key) ?? 0) + 1
    this.repeats.set(key, count)
    if (!this.legal.length) this.result = { winner: 1 - this.side, reason: 'No moves left' }
    else if (count >= 3) this.result = { reason: 'Threefold repetition' }
    else if (this.quiet >= 80) this.result = { reason: '40 quiet turns each' }
    return true
  }

  position(): Position {
    return { side: this.side, cells: [...this.cells], last: this.last, forced: this.forced,
      result: this.result, legal: this.result ? [] : this.legal }
  }
}
