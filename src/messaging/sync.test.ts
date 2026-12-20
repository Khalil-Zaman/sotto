import { describe, expect, it } from 'vitest'
import { buildSummary, missingFrom, summaryCovers } from './sync'
import type { StoredEvent } from '../storage/types'
import { Backoff } from './backoff'

const ev = (from: string, seq: number, extra: Partial<StoredEvent> = {}): StoredEvent => ({
  id: `${from}${seq}`,
  room: 'r',
  from,
  seq,
  lamport: seq,
  ts: seq,
  type: 'chat',
  receivedAt: 0,
  sealed: { v: 1, id: `${from}${seq}`, r: 'r', n: 'n', c: 'c' },
  ...extra,
})

describe('summary', () => {
  it('tracks contiguous high-water marks and gaps', () => {
    const s = buildSummary([ev('a', 1), ev('a', 2), ev('a', 4), ev('a', 7), ev('b', 2)])
    expect(s).toEqual({ a: { c: 2, x: [4, 7] }, b: { c: 0, x: [2] } })
    expect(summaryCovers(s, 'a', 2)).toBe(true)
    expect(summaryCovers(s, 'a', 3)).toBe(false)
    expect(summaryCovers(s, 'a', 4)).toBe(true)
    expect(summaryCovers(s, 'c', 1)).toBe(false)
  })

  it('handles duplicates and unordered input', () => {
    expect(buildSummary([ev('a', 3), ev('a', 1), ev('a', 2), ev('a', 2)])).toEqual({ a: { c: 3 } })
  })

  it('returns exactly the missing live events', () => {
    const mine = [ev('a', 1), ev('a', 2), ev('a', 3), ev('b', 1), ev('b', 2, { gone: true, sealed: undefined })]
    const theirs = buildSummary([ev('a', 1), ev('a', 3)])
    // oldest first by Lamport clock: b1 (lamport 1) before a2 (lamport 2)
    expect(missingFrom(theirs, mine).map((e) => e.id)).toEqual(['b1', 'a2'])
  })

  it('counts tombstones as held so deleted content is never re-sent', () => {
    const remote = [ev('a', 1), ev('a', 2)] // a2 still exists on a stale peer
    const local = buildSummary([ev('a', 1), ev('a', 2, { gone: true })])
    expect(missingFrom(local, remote)).toEqual([])
  })
})

describe('backoff', () => {
  it('grows exponentially with jitter and resets', () => {
    const b = new Backoff(1000, 8000, () => 0.999, 0)
    expect([b.next(), b.next(), b.next(), b.next(), b.next()]).toEqual([999, 1998, 3996, 7992, 7992])
    b.reset()
    expect(b.next()).toBe(999)
  })
  it('never goes below the floor', () => {
    const b = new Backoff(1000, 8000, () => 0, 500)
    expect(b.next()).toBe(500)
  })
})

it('advances across capped summaries even when sequence one is unavailable', () => {
  const history = Array.from({ length: 3000 }, (_, i) => ev('alice', i + 2))
  const held = new Set<StoredEvent>()
  const acknowledged = new Set<string>()
  for (let i = 0; i < 3; i++) {
    const batch = missingFrom(buildSummary(held), history, 2000, acknowledged)
    for (const event of batch) {
      held.add(event)
      acknowledged.add(event.id)
    }
    if (i === 2) expect(batch).toHaveLength(0)
  }
  expect(held.size).toBe(history.length)
})
