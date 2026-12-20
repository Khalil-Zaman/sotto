import { describe, expect, it } from 'vitest'
import { concatBytes } from '../crypto/encoding'
import { newRoomSecret } from '../crypto/room'
import { openEvent } from '../crypto/seal'
import { deriveRoomKeys } from '../crypto/room'
import { MemoryHub } from '../network/memory'
import { isInnerEvent, isSealedEvent, LIMITS, type SealedEvent } from '../protocol/schema'
import { bringOnline, goOffline, makeDevice, until } from '../test/helpers'
import { eventBatches } from './engine'
import { decodeMedia, mediaView, sendMedia } from './media'

describe('media and game events', () => {
  const id = 'A'.repeat(22)
  const base = { room: id, v: 2, from: 'A'.repeat(43), seq: 1, lamport: 1, ts: 100 }
  it('keeps legacy text and new events on separate versions', () => {
    const chat = { ...base, type: 'chat', body: { text: 'hello' } }
    const note = { ...base, type: 'thread', body: { root: id, text: 'hello' } }
    expect(isInnerEvent({ ...chat, v: 1 })).toBe(true)
    expect(isInnerEvent(chat)).toBe(false)
    expect(isInnerEvent(note)).toBe(true)
    expect(isInnerEvent({ ...note, v: 1 })).toBe(false)
    expect(isInnerEvent({ ...note, body: { root: id, text: 'x'.repeat(501) } })).toBe(false)
    expect(isInnerEvent({ ...note, body: { root: id, text: 'x', admin: true } })).toBe(false)
  })

  it('bounds chunks, references, expiry, formats and audience', () => {
    const snap = { ...base, type: 'snap', exp: 500 }
    const body = { parts: [id], caption: 'hi', mode: 'story', mime: 'image/jpeg' }
    expect(isInnerEvent({ ...snap, body })).toBe(true)
    expect(isInnerEvent({ ...snap, body, exp: undefined })).toBe(false)
    expect(isInnerEvent({ ...snap, body, exp: 90000000 })).toBe(false)
    for (const extra of [{ parts: [id, id] }, { parts: [] }, { mime: 'image/svg+xml' },
      { caption: 'x'.repeat(241) }, { to: 'B'.repeat(43) }, { mode: 'other' }, { link: 'link' }]) {
      expect(isInnerEvent({ ...snap, body: { ...body, ...extra } })).toBe(false)
    }
    for (const data of ['+/', '', 'A'.repeat(LIMITS.partChars + 1)]) {
      expect(isInnerEvent({ ...base, type: 'part', body: { data } })).toBe(false)
    }
  })

  it('keeps large sync and resend frames below the transport limit', () => {
    const e: SealedEvent = { v: 2, r: id, id, n: 'A'.repeat(16), c: 'a'.repeat(LIMITS.ciphertextChars) }
    const batches = eventBatches(Array(145).fill(e))
    expect(batches.flat().length).toBe(145)
    for (const batch of batches) expect(JSON.stringify({ t: 'ev', e: batch, s: 1 }).length).toBeLessThan(LIMITS.frameBytes)
  })

  it('relays a direct photo through a third device, then expires the chunks and manifest', async () => {
    const hub = new MemoryHub()
    const secret = newRoomSecret()
    const keys = await deriveRoomKeys(secret)
    const [a, b, c] = [makeDevice('A'), makeDevice('B'), makeDevice('C')] as const
    let now = Date.now()
    const online = (d: typeof a) => bringOnline(d, hub, secret, { now: () => now })
    const recipient = b.self.identity.publicKey
    const sender = a.self.identity.publicKey
    const events = (d: typeof a) => d.store.roomEvents(keys.roomId)
    const snaps = async (d: typeof a) => mediaView((await events(d)).filter(e => !e.gone), d.self.identity.publicKey).snaps
    try {
      await online(a)
      await online(b)
      await online(c)
      await until(async () => (await events(a)).filter(e => e.type === 'inbox').length === 3)
      await goOffline(b)
      const bytes = new Uint8Array(37000).fill(27)
      const posted = await sendMedia(a.engine!, bytes, { mode: 'once', mime: 'image/jpeg', caption: 'Just B', to: recipient }, undefined, now)
      expect(posted.sealed!.v).toBe(2)
      expect(isSealedEvent(posted.sealed)).toBe(true)
      expect((await openEvent({ ...posted.sealed!, v: 1 }, keys.encKey, keys.roomId)).ok).toBe(false)
      await until(async () => (await events(c)).filter(e => e.type === 'part' || e.type === 'snap').length === 5)
      expect(await snaps(c)).toEqual([])
      expect(JSON.stringify(await events(c))).not.toContain('Just B')
      await goOffline(a)
      await online(b)
      await until(async () => (await snaps(b))[0]?.data.length === 4)
      const data = concatBytes(...decodeMedia((await snaps(b))[0]!))
      await expect(c.engine!.readDirect(sender, recipient, data, 3)).rejects.toThrow()
      const opened = await b.engine!.readDirect(sender, recipient, data, 3)
      expect(opened.caption).toBe('Just B')
      expect(opened.bytes).toEqual(bytes)
      now += 86_400_001
      await b.engine!.expireAndPrune()
      expect(await snaps(b)).toHaveLength(0)
      expect((await events(b)).filter(e => e.gone && !e.inner && !e.sealed)).toHaveLength(5)
    } finally {
      await Promise.all([a,b,c].map(goOffline))
    }
  })
})

it('serves ordinary history to legacy peers without repeatedly pushing unsupported media', async () => {
  const hub = new MemoryHub()
  const a = makeDevice('A')
  const secret = newRoomSecret()
  const keys = await deriveRoomKeys(secret)
  const engine = await bringOnline(a, hub, secret)
  await engine.sendChat('hello')
  await engine.publish('thread', { root: 'A'.repeat(22), text: 'Game discussion' })
  const legacy = await hub.factory().join({ roomId: keys.roomId, password: keys.signalPassword })
  const received: SealedEvent[] = []
  let complete = false
  legacy.onFrame(raw => {
    const f = raw as { t: string; e: SealedEvent[] }
    if (f.t === 'ev') received.push(...f.e)
    if (f.t === 'sd') complete = true
  })
  try {
    legacy.send({ t: 'sum', s: {} })
    await until(() => complete)
    expect(received.length).toBeGreaterThanOrEqual(2)
    expect(received.every(e => e.v === 1)).toBe(true)
    legacy.send({ t: 'caps', v: 2 })
    legacy.send({ t: 'sum', s: {} })
    await until(() => received.some(e => e.v === 2))
  } finally {
    await legacy.leave()
    await goOffline(a)
  }
})
