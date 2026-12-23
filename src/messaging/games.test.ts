import { expect, it } from 'vitest'
import { canPlay, finished, invitation, moveText, replay, target, type Kind } from './games'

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

