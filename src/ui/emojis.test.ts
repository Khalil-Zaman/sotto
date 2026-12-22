import { expect, it } from 'vitest'
import { isInnerEvent } from '../protocol/schema'
import { emojiGroups } from './emojis'

it('every emoji can be sent as a reaction, and none is listed twice', () => {
  const all = emojiGroups.flatMap(([, list]) => list)
  expect(new Set(all).size).toBe(all.length)
  const id = 'A'.repeat(22)
  const event = (emoji: string) => ({ v: 1, room: id, from: 'A'.repeat(43), seq: 1, lamport: 1, ts: 1, type: 'reaction', body: { target: id, emoji, on: true } })
  if (!isInnerEvent(event('👍'))) throw Error('The sample event is out of date')
  expect(all.filter(e => !isInnerEvent(event(e)))).toEqual([])
})
