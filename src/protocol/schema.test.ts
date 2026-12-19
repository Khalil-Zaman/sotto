import { describe, expect, it } from 'vitest'
import { generateIdentity } from '../crypto/identity'
import { isEmoji, isInnerEvent, isSealedEvent, LIMITS, parseFrame, type InnerEvent } from './schema'

const pub = generateIdentity().publicKey
const room = 'AAAAAAAAAAAAAAAAAAAAAA'
const base: InnerEvent = { v: 1, type: 'chat', room, from: pub, seq: 1, lamport: 1, ts: 1, body: { text: 'hi' } }

describe('inner event validation', () => {
  it('accepts a valid chat', () => expect(isInnerEvent(base)).toBe(true))
  it('rejects unknown fields', () => expect(isInnerEvent({ ...base, extra: 1 })).toBe(false))
  it('rejects unknown types', () => expect(isInnerEvent({ ...base, type: 'plugin' })).toBe(false))
  it('rejects empty and oversize text', () => {
    expect(isInnerEvent({ ...base, body: { text: '   ' } })).toBe(false)
    expect(isInnerEvent({ ...base, body: { text: 'x'.repeat(LIMITS.textChars + 1) } })).toBe(false)
  })
  it('rejects control characters', () => {
    expect(isInnerEvent({ ...base, body: { text: 'a\u0000b' } })).toBe(false)
    expect(isInnerEvent({ ...base, body: { text: 'line1\nline2' } })).toBe(true)
  })
  it('rejects bad numbers', () => {
    expect(isInnerEvent({ ...base, seq: 0 })).toBe(false)
    expect(isInnerEvent({ ...base, seq: 1.5 })).toBe(false)
    expect(isInnerEvent({ ...base, lamport: -1 })).toBe(false)
  })
  it('validates reactions and emoji', () => {
    const r = { ...base, type: 'reaction', body: { target: room, emoji: '👍', on: true } }
    expect(isInnerEvent(r)).toBe(true)
    expect(isInnerEvent({ ...r, body: { target: room, emoji: '<img>', on: true } })).toBe(false)
    expect(isEmoji('🇬🇧')).toBe(true)
    expect(isEmoji('a')).toBe(false)
  })
  it('validates receipts', () => {
    const r = { ...base, type: 'receipt', body: { delivered: [room], read: [] } }
    expect(isInnerEvent(r)).toBe(true)
    expect(isInnerEvent({ ...r, body: { delivered: [], read: [] } })).toBe(false)
    expect(isInnerEvent({ ...r, body: { delivered: ['nope'], read: [] } })).toBe(false)
  })
  it('validates profiles', () => {
    const p = { ...base, type: 'profile', body: { name: 'Ann', emoji: '🦊', color: '#112233' } }
    expect(isInnerEvent(p)).toBe(true)
    expect(isInnerEvent({ ...p, body: { name: 'Ann', emoji: '🦊', color: 'red;background:url(x)' } })).toBe(false)
  })
})

describe('envelope and frames', () => {
  it('validates sealed envelopes', () => {
    const ok = { v: 1, id: room, r: room, n: 'AAAAAAAAAAAAAAAA', c: 'A'.repeat(40) }
    expect(isSealedEvent(ok)).toBe(true)
    expect(isSealedEvent({ ...ok, from: pub })).toBe(false)
    expect(isSealedEvent({ ...ok, c: 'A'.repeat(LIMITS.ciphertextChars + 1) })).toBe(false)
    expect(isSealedEvent({ ...ok, id: 'short' })).toBe(false)
  })
  it('parses frames strictly', () => {
    expect(parseFrame({ t: 'typ', on: true })).not.toBeNull()
    expect(parseFrame({ t: 'typ', on: 'yes' })).toBeNull()
    expect(parseFrame({ t: 'ack', ids: [room] })).not.toBeNull()
    expect(parseFrame({ t: 'ack', ids: new Array(LIMITS.idsPerList + 1).fill(room) })).toBeNull()
    expect(parseFrame({ t: 'sum', s: { [pub]: { c: 3, x: [5] } } })).not.toBeNull()
    expect(parseFrame({ t: 'sum', s: { notakey: { c: 3 } } })).toBeNull()
    expect(parseFrame({ t: 'ev', e: [] })).toBeNull()
    expect(parseFrame({ t: 'nope' })).toBeNull()
    expect(parseFrame('string')).toBeNull()
    expect(parseFrame(null)).toBeNull()
  })
})
