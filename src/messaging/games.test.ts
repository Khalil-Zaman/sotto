import { expect, it } from 'vitest'
import { callsFor, canPlay, finished, invitation, moveText, replay, roomGames, target, type Kind } from './games'
import type { MessageView } from './view'

function start(kind: Kind) {
  const log = [{ id: '0', from: 'a', text: invitation(kind), replyTo: undefined as { id: string } | undefined }]
  const state = () => replay(log).rounds.get('0')!
  const move = (n: number, from?: string, parent?: string) => {
    const r = state()
    log.push({
      id: String(log.length), from: from ?? (r.moves.length % 2 ? 'b' : 'a'),
      text: moveText(r, n), replyTo: { id: parent ?? r.moves.at(-1) ?? r.id },
    })
  }
  return { state, move }
}

it('only accepts legal turns, seats and replies, including after a win', () => {
  const { state, move } = start('crosses')
  move(2, 'b')
  move(0)
  move(1, 'a')
  move(0, 'b')
  move(3, 'b')
  move(5, 'c', '2')
  move(1)
  move(4, 'c')
  move(4, 'b')
  move(2)
  move(8)
  expect(state().players).toEqual(['a', 'b'])
  expect(state().moves).toHaveLength(5)
  expect(state().winning.sort()).toEqual([0, 1, 2])
  expect(canPlay(state(), 'b')).toBe(false)
})

it('ends a full board in a draw', () => {
  const { state, move } = start('crosses')
  for (const n of [0, 1, 2, 4, 3, 5, 7, 6, 8]) move(n)
  expect(finished(state())).toBe(true)
  expect(state().winning).toEqual([])
})

it('drops pieces to the lowest available row and rejects full columns', () => {
  const { state, move } = start('four')
  for (let i = 0; i < 7; i++) move(3)
  expect(state().moves).toHaveLength(6)
  expect(target(state(), 3)).toBe(-1)
  expect(target(state(), 4)).toBe(39)
})

it('detects a diagonal line', () => {
  const { state, move } = start('four')
  for (const n of [0, 1, 1, 2, 3, 2, 2, 3, 5, 3, 3]) move(n)
  expect(state().winning).toHaveLength(4)
})

it('only tells whoever plays next about a move, and nobody about one that did not count', () => {
  const say = (id: string, from: string, text: string, to?: string) => ({ id, from, text, replyTo: to ? { id: to } : undefined, ts: 1 }) as unknown as MessageView
  const log = [say('0', 'a', invitation('crosses')), say('1', 'a', '🎲 X at A1', '0'), say('2', 'b', '🎲 O at B2', '1'), say('3', 'c', '🎲 O at C3', '1')]
  const room = { ...roomGames(log), gameLog: new Map([['0', log.slice(1)]]) }
  expect(['a', 'b', 'c'].map(p => callsFor(room, '2', p))).toEqual([true, false, false])
  expect(['a', 'b', 'c'].map(p => callsFor(room, '3', p))).toEqual([false, false, false])
  expect(callsFor(room, '0', 'c')).toBe(true) // the invitation itself
  expect(callsFor(room, 'ordinary chat', 'c')).toBe(true)
})
