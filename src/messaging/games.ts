import { boardNames, ChessReplay, CheckersReplay, resignText, type BoardKind, type Position } from '../protocol/boards'
import { cardGames, endText, isLudo, replayCards, type CardRound } from './cards'
import type { MessageView } from './view'

export const games = {
  crosses: { name: 'Noughts and Crosses', width: 3, height: 3, goal: 3 },
  four: { name: 'Four in a Row', width: 7, height: 6, goal: 4 },
}
export type Kind = keyof typeof games
export const kinds = Object.keys(games) as Kind[]
export const invitation = (kind: Kind) => `🎲 ${games[kind].name} · Tap to play`

export interface Round {
  id: string
  kind: Kind
  players: string[]
  cells: string[]
  moves: string[]
  winning: number[]
  /** Where the latest piece went */
  last?: number
  ended?: string
}

export function turn(r: Round) {
  return r.moves.length % 2
}

export function finished(r: Round) {
  return r.winning.length > 0 || r.moves.length === r.cells.length
}

export function canPlay(r: Round, pub: string) {
  if (finished(r) || r.ended) return false
  const player = r.players[turn(r)]
  return player ? player === pub : pub !== r.players[0]
}

export function target(r: Round, choice: number) {
  if (r.kind === 'crosses') return choice
  const { width, height } = games.four
  for (let row = height - 1; row >= 0; row--) {
    const i = row * width + choice
    if (!r.cells[i]) return i
  }
  return -1
}

export function moveText(r: Round, choice: number) {
  const mark = turn(r) ? 'O' : 'X'
  return r.kind === 'four'
    ? `🎲 ${mark} in column ${choice + 1}`
    : `🎲 ${mark} at ${'ABC'[choice % 3]}${1 + Math.floor(choice / 3)}`
}

function winningLine(r: Round, i: number) {
  const { width, height, goal } = games[r.kind]
  for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]] as const) {
    const line = [i]
    for (const sign of [-1, 1]) {
      let x = i % width + sign * dx
      let y = Math.floor(i / width) + sign * dy
      while (x >= 0 && x < width && y >= 0 && y < height && r.cells[y * width + x] === r.cells[i]) {
        line.push(y * width + x)
        x += sign * dx
        y += sign * dy
      }
    }
    if (line.length >= goal) return line
  }
  return []
}

// Readable v1 chats form a chain. Only the first legal reply to the current
// tip in the room's deterministic order advances it, even after offline forks.
export function replay(messages: Pick<MessageView, 'id' | 'from' | 'text' | 'replyTo'>[]) {
  const rounds = new Map<string, Round>()
  const byMessage = new Map<string, Round>()
  for (const m of messages) {
    if (!m.text.startsWith('🎲 ')) continue
    if (!m.replyTo) {
      const kind = kinds.find(k => m.text === invitation(k))
      if (!kind) continue
      const { width, height } = games[kind]
      const r: Round = {
        id: m.id, kind, players: [m.from], cells: Array(width * height).fill(''), moves: [], winning: [],
      }
      rounds.set(m.id, r)
      byMessage.set(m.id, r)
      continue
    }
    const r = byMessage.get(m.replyTo.id)
    if (!r || (r.moves.at(-1) ?? r.id) !== m.replyTo.id) continue
    if (m.text === endText && r.players.includes(m.from) && !finished(r) && !r.ended) {
      r.ended = m.from
      byMessage.set(m.id, r)
      continue
    }
    if (!canPlay(r, m.from)) continue
    const choices = r.kind === 'four' ? 7 : 9
    for (let n = 0; n < choices; n++) {
      if (moveText(r, n) !== m.text) continue
      const i = target(r, n)
      if (i < 0 || r.cells[i]) break
      r.players[turn(r)] = m.from
      r.cells[i] = turn(r) ? 'O' : 'X'
      r.moves.push(m.id)
      r.winning = winningLine(r, i)
      r.last = i
      byMessage.set(m.id, r)
      break
    }
  }
  return { rounds, byMessage }
}

export interface StrategyRound {
  id: string
  kind: BoardKind
  players: string[]
  moves: string[]
  position: Position
  /** An invitation taken back before anyone joined. After that there is resigning. */
  ended?: string
}

export const boardInvite = (kind: BoardKind) => `🎲 ${boardNames[kind]} · Tap to play`
export const colors = { chess: ['White', 'Black'], checkers: ['Red', 'Ivory'] } as const

function seatOpen(players: string[], side: number, pub: string) {
  return players[side] ? players[side] === pub : !players.includes(pub)
}

export function canMove(r: StrategyRound, pub: string) {
  return !r.position.result && !r.ended && seatOpen(r.players, r.position.side, pub)
}

// Keep mutable rules engines local to replay. Only expose the final position to React.
export function replayStrategy(messages: Pick<MessageView, 'id' | 'from' | 'text' | 'replyTo'>[]) {
  const pending = new Map<string, { kind: BoardKind; players: string[]; moves: string[]; rules: ChessReplay | CheckersReplay; ended?: string }>()
  const tips = new Map<string, string>()
  for (const m of messages) {
    if (!m.text.startsWith('🎲 ')) continue
    if (!m.replyTo) {
      const kind = m.text === boardInvite('chess') ? 'chess' : m.text === boardInvite('checkers') ? 'checkers' : null
      if (!kind) continue
      pending.set(m.id, { kind, players: [m.from], moves: [], rules: kind === 'chess' ? new ChessReplay() : new CheckersReplay() })
      tips.set(m.id, m.id)
      continue
    }
    const root = tips.get(m.replyTo.id)
    if (!root) continue
    const game = pending.get(root)!
    const { rules, players, moves } = game
    if (rules.result || game.ended) continue
    const side = rules.side
    if (m.text === endText) {
      if (players.length > 1 || m.from !== players[0]) continue
      game.ended = m.from
    } else if (m.text === resignText) {
      const seat = players.indexOf(m.from)
      if (players.length !== 2 || seat < 0) continue
      rules.result = { winner: 1 - seat, reason: 'Resignation' }
    } else {
      if (!seatOpen(players, side, m.from) || !rules.play(m.text)) continue
      players[side] = m.from
    }
    moves.push(m.id)
    tips.delete(m.replyTo.id)
    tips.set(m.id, root)
  }
  const byMessage = new Map<string, StrategyRound>()
  for (const [id, { kind, players, moves, rules, ended }] of pending) {
    const r = { id, kind, players, moves, position: rules.position(), ...(ended ? { ended } : {}) }
    byMessage.set(id, r)
    for (const move of moves) byMessage.set(move, r)
  }
  return byMessage
}

export type RoomGame = Round | CardRound | StrategyRound
export function isCardRound(r: RoomGame): r is CardRound {
  return !('cells' in r) && !('position' in r)
}
export const gameName = (r: RoomGame) => 'position' in r ? boardNames[r.kind] :
  isCardRound(r) ? cardGames[r.kind].name : games[r.kind].name

interface GameIndex {
  rounds: Map<string, RoomGame>
  byMessage: Map<string, RoomGame>
  gameIds: string[]
}

export function roomGames(messages: MessageView[], previous?: GameIndex): GameIndex {
  // IDs bind immutable signed messages. A receipt, presence update or ordinary
  // chat cannot change a game. Include rejected moves so a late parent or a
  // reordered offline branch always invalidates the previous replay.
  const gameIds = messages.filter(m => m.text.startsWith('🎲 ')).map(m => m.id)
  if (previous && gameIds.length === previous.gameIds.length && gameIds.every((id, i) => id === previous.gameIds[i])) {
    return { rounds: previous.rounds, byMessage: previous.byMessage, gameIds }
  }
  const boards = replay(messages)
  const cards = replayCards(messages)
  const strategy = replayStrategy(messages)
  const rounds = new Map<string, RoomGame>()
  const byMessage = new Map<string, RoomGame>()
  for (const m of messages) {
    const r = boards.byMessage.get(m.id) ?? cards.byMessage.get(m.id) ?? strategy.get(m.id)
    if (!r) continue
    byMessage.set(m.id, r)
    if (m.id === r.id) rounds.set(r.id, r)
  }
  return { rounds, byMessage, gameIds }
}

export function gameOver(r: RoomGame) {
  if (r.ended) return true
  if ('position' in r) return !!r.position.result
  return isCardRound(r) ? !!r.table?.winners.length : finished(r)
}
export function myTurn(r: RoomGame, self: string) {
  if (gameOver(r)) return false
  if ('position' in r) return r.players[r.position.side] === self
  if (isCardRound(r)) return r.table ? r.players[r.table.current] === self : r.players[0] === self && r.players.length >= cardGames[r.kind].min
  return r.players[turn(r)] === self
}
/** Whether this person can end the game for everyone. */
export function canEnd(r: RoomGame, self: string) {
  if (gameOver(r)) return false
  if ('position' in r) return r.players.length === 1 && r.players[0] === self
  return isCardRound(r) && !r.table ? r.players[0] === self : r.players.includes(self)
}
export function gameStatus(r: RoomGame, self: string, name: (pub: string) => string) {
  if (r.ended) return name(r.ended) + ' ended the game'
  if ('position' in r) {
    const { side, result, check, forced } = r.position
    if (result) {
      if (result.winner === undefined) return 'Draw · ' + result.reason
      return name(r.players[result.winner]!) + ' won! · ' + result.reason
    }
    const player = r.players[side]
    if (!player) return canMove(r, self) ? 'Play to join as ' + colors[r.kind][side] : 'Waiting for a second player'
    const action = player === self ? forced !== undefined ? 'Continue your jump' : 'Your turn' : 'Waiting for ' + name(player)
    return check !== undefined ? 'Check · ' + action : action
  }
  if (isCardRound(r)) {
    const t = r.table
    if (!t) return r.players.length + ' of ' + cardGames[r.kind].max + ' seats · ' + (r.players.length < cardGames[r.kind].min ? 'Need ' + (cardGames[r.kind].min - r.players.length) + ' more' : isLudo(r.kind) ? 'Ready to start' : 'Ready to deal')
    if (t.winners.length) return t.winners.map(i => name(r.players[i]!)).join(' & ') + (t.winners.length > 1 ? ' tied' : ' won!')
    return myTurn(r, self) ? 'Your turn' : 'Waiting for ' + name(r.players[t.current]!)
  }
  if (r.winning.length) return name(r.players[1 - turn(r)]!) + ' won!'
  if (finished(r)) return 'Draw'
  if (canPlay(r, self)) return r.players.length === 1 && turn(r) ? 'Play to join as O' : 'Your turn'
  const next = r.players[turn(r)]
  return next ? 'Waiting for ' + name(next) : 'Waiting for a second player'
}
