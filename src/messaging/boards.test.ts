import { describe, expect, it } from 'vitest'
import { CheckersReplay, ChessReplay, resignText, square, type BoardKind } from '../protocol/boards'
import { boardInvite, canMove, gameStatus, myTurn, replayStrategy } from './games'

function game(kind: BoardKind) {
  const log: Parameters<typeof replayStrategy>[0] = [{ id: '0', from: 'A', text: boardInvite(kind) }]
  const current = () => replayStrategy(log).get('0')!
  const send = (from: string, move: string, parent = current().moves.at(-1) ?? '0') => {
    const text = move === resignText ? move : '🎲 ' + (kind === 'chess' ? 'Chess ' : 'Checkers ') + move
    log.push({ id: String(log.length), text, from, replyTo: { id: parent } })
  }
  return { current, send }
}

describe('chess', () => {
  it('validates the first opponent, turn, legality, parent, and checkmate through replay', () => {
    const { send, current } = game('chess')
    send('B', 'e2–e4')
    send('A', 'e2–e5')
    send('A', 'f2–f3=Q')
    expect(current().moves).toHaveLength(0)
    send('A', 'f2–f3')
    expect(canMove(current(), 'B')).toBe(true)
    send('A', 'e7–e5')
    send('B', 'e7–e5')
    send('C', 'e7–e6', '4')
    send('A', 'g2–g4')
    send('C', 'd8–h4')
    expect(myTurn(current(), 'B')).toBe(true)
    send('B', 'd8–h4')
    send('A', 'a2–a3')
    expect(current().players).toEqual(['A','B'])
    expect(current().moves).toHaveLength(4)
    expect(gameStatus(current(), 'A', p => p)).toBe('B won! · Checkmate')
    expect(current().position.legal).toEqual([])
  })

  it('handles castling, en passant and threefold repetition', () => {
    const play = (moves: string[]) => {
      const g = new ChessReplay()
      for (const move of moves) expect(g.play('🎲 Chess ' + move)).toBe(true)
      return g.position()
    }
    const castle = play(['e2–e4','e7–e5','g1–f3','b8–c6','f1–c4','f8–e7','e1–g1'])
    expect(castle.cells.slice(60)).toEqual(['','R','K',''])
    const capture = play(['e2–e4','a7–a6','e4–e5','d7–d5','e5–d6'])
    expect(capture.cells[19]).toBe('P')
    expect(capture.cells[27]).toBe('')
    const cycle = ['g1–f3','g8–f6','f3–g1','f6–g8']
    expect(play([...cycle,...cycle]).result?.reason).toBe('Threefold repetition')
  })

  it('requires a promotion choice and supports underpromotion', () => {
    const g = new ChessReplay()
    for (const move of ['a2–a4','h7–h5','a4–a5','h5–h4','a5–a6','h4–h3','a6–b7','h3–g2'])
      expect(g.play('🎲 Chess ' + move)).toBe(true)
    expect(g.position().legal.filter(m => square(m.from) === 'b7' && square(m.to) === 'a8')).toHaveLength(4)
    expect(g.play('🎲 Chess b7–a8')).toBe(false)
    expect(g.play('🎲 Chess b7–a8=N')).toBe(true)
    expect(g.position().cells[0]).toBe('N')
  })
})

function checkers(pieces: Record<string, string>) {
  return new CheckersReplay(Array.from({ length: 64 }, (_, i) => pieces[square(i)] ?? ''))
}

describe('checkers', () => {
  it('requires captures and prevents other seats from playing or resigning', () => {
    const { send, current } = game('checkers')
    send('A','a3–b4')
    send('B','d6–c5')
    send('A','c3–d4')
    send('C',resignText)
    expect(current().moves).toHaveLength(2)
    send('A','b4–d6')
    expect(current().position.cells[26]).toBe('')
    expect(current().position.cells[19]).toBe('M')
    send('A', resignText)
    expect(current().position.result).toEqual({ winner: 1, reason: 'Resignation' })
    expect(canMove(current(), 'B')).toBe(false)
  })

  it('locks a multi-jump to the same player and piece, then wins by capture', () => {
    const g = checkers({ a3:'M', b4:'m', d6:'m', e5:'M' })
    expect(g.play('🎲 Checkers a3–c5')).toBe(true)
    expect(g.side).toBe(0)
    expect(g.position().forced).toBe(26)
    expect(g.play('🎲 Checkers e5–c7')).toBe(false)
    expect(g.play('🎲 Checkers c5–e7')).toBe(true)
    expect(g.result?.winner).toBe(0)
  })

  it('ends the turn on crowning and allows backward king moves', () => {
    const g = checkers({ b6:'M', c7:'m', e7:'m' })
    expect(g.play('🎲 Checkers b6–d8')).toBe(true)
    expect(g.position().cells[3]).toBe('K')
    expect(g.side).toBe(1)
    expect(g.play('🎲 Checkers e7–f6')).toBe(true)
    expect(g.play('🎲 Checkers d8–c7')).toBe(true)
  })

  it('awards a blocked win and never wraps around edges', () => {
    const g = checkers({ a7:'m', c5:'M', g3:'M', b6:'M' })
    expect(g.play('🎲 Checkers g3–h4')).toBe(true)
    expect(g.result?.winner).toBe(0)
  })
})

it('reuses games for unrelated chat, but replays a late move and offline forks', async () => {
  const { roomGames } = await import('./games')
  const msg = (id: string, text: string, parent?: string) => ({
    id, text, from: 'A', mine: true, ts: 0, lamport: 0, reactions: [], readBy: [], deliveredTo: [],
    replyTo: parent ? { id: parent } : undefined,
  })
  const root = msg('root', boardInvite('chess'))
  const open = roomGames([root])
  expect(roomGames([root, msg('normal', 'Hello')], open).rounds).toBe(open.rounds)
  const a = msg('a', '🎲 Chess e2–e4', 'root')
  const b = msg('b', '🎲 Chess d2–d4', 'root')
  const first = roomGames([root, a, b], open)
  expect(first.byMessage.has('a')).toBe(true)
  expect(first.byMessage.has('b')).toBe(false)
  const reordered = roomGames([root, b, a], first)
  expect(reordered.byMessage.has('a')).toBe(false)
  expect(reordered.byMessage.has('b')).toBe(true)
  expect(open.rounds.get('root')!.moves).toEqual([])
})

it('draws checkers on the third occurrence of the same position and turn', () => {
  const g = checkers({ a1: 'K', h8: 'k' })
  for (let i = 0; i < 2; i++) {
    for (const move of ['a1–b2', 'h8–g7', 'b2–a1', 'g7–h8'])
      expect(g.play('🎲 Checkers ' + move)).toBe(true)
  }
  expect(g.result).toEqual({ reason: 'Threefold repetition' })
})
