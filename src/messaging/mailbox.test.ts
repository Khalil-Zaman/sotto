import { describe, expect, it, vi } from 'vitest'
import { randomBytes, toB64u } from '../crypto/encoding'
import { mailboxKeys, pack, signRelay, unpack, verifyRelay } from '../crypto/mail'
import { newRoomSecret } from '../crypto/room'
import { Blossom } from '../network/blossom'
import { MemoryHub } from '../network/memory'
import { providerOrigin } from '../network/providers'
import { isBundle, isMailPacket, maxBlobBytes, relayResponse } from '../protocol/schema'
import { bringOnline, goOffline, makeDevice, until } from '../test/helpers'
import { deliveryState } from './view'

describe('offline delivery', () => {
  it('separates mailbox keys and rejects changed events and ciphertext', async () => {
    const secret = newRoomSecret()
    const a = await mailboxKeys(secret)
    const b = await mailboxKeys(newRoomSecret())
    expect(await mailboxKeys(secret)).toEqual(a)
    expect(a.tag).not.toBe(b.tag)
    const bytes = await pack({ message: 'hello' }, a.key)
    expect(await unpack(bytes, a.key)).toEqual({ message: 'hello' })
    await expect(unpack(bytes, b.key)).rejects.toThrow()
    const event = await signRelay(4578, [['t', a.tag], ['expiration', '1000']], toB64u(bytes))
    expect(await verifyRelay(event)).toBe(true)
    expect(await verifyRelay({ ...event, content: event.content + 'a' })).toBe(false)
    expect(relayResponse(JSON.stringify(['EVENT', 'mail', event]))?.type).toBe('event')
    expect(relayResponse(JSON.stringify(['OK', event.id, 'true']))).toBeUndefined()
    expect(relayResponse('x'.repeat(40001))).toBeUndefined()
    bytes[13] = bytes[13]! ^ 1
    await expect(unpack(bytes, a.key)).rejects.toThrow()
  })

  it('persists acceptance separately from peer evidence and validates mailbox events', async () => {
    const secret = newRoomSecret()
    const a = makeDevice('A'), b = makeDevice('B')
    const sender = await bringOnline(a, new MemoryHub(), secret)
    const receiver = await bringOnline(b, new MemoryHub(), secret)
    try {
      await sender.configureMailbox('test')
      const e = await sender.publish('chat', { text: 'hello' })
      expect(sender.getRoom().mailbox!.after).toBeLessThan(e.seq)
      await sender.markQueued(e.id, Date.now() + 10000)
      await sender.receiveMail([e.sealed!])
      const saved = (await a.store.getEvent(e.id))!
      expect(saved.acked).toBe(false)
      expect(deliveryState(saved, ['B'], [], [])).toBe('queued')
      expect(deliveryState({ queuedUntil: 1 }, ['B'], [], [])).toBe('pending')
      await receiver.receiveMail([{ ...e.sealed!, n: toB64u(randomBytes(12)) }])
      expect(await b.store.getEvent(e.id)).toBeUndefined()
      await receiver.receiveMail([e.sealed!, e.sealed!])
      await until(async () => (await receiver.events()).some(x => x.type === 'receipt'))
      const receipts = (await receiver.events()).filter(x => x.type === 'receipt')
      expect(receipts).toHaveLength(1)
      await sender.receiveMail([receipts[0]!.sealed!])
      expect((await sender.events()).some(x => x.id === receipts[0]!.id)).toBe(true)
      await sender.configureMailbox()
      expect(sender.getRoom().mailbox).toBeUndefined()
    } finally { await goOffline(a); await goOffline(b) }
  })

  it('bounds media references and rejects redirects and untrusted destinations', async () => {
    const id = 'A'.repeat(22)
    const event = { v: 2, r: id, id, n: 'A'.repeat(16), c: 'A'.repeat(22) }
    const file = { size: 100, hash: 'a'.repeat(64), key: newRoomSecret() }
    const packet = { v: 1, until: 123, event, file }
    expect(isMailPacket(packet)).toBe(true)
    for (const patch of [{ size: maxBlobBytes + 1 }, { hash: '../' }, { url: 'https://invalid.example' }])
      expect(isMailPacket({ ...packet, file: { ...file, ...patch } })).toBe(false)
    expect(isBundle([event], [id], id)).toBe(true)
    expect(isBundle([event], ['B'.repeat(22)], id)).toBe(false)
    for (const origin of ['http://example.org', 'https://example.org/a', 'https://a@b.org'])
      expect(() => providerOrigin(origin, 'https:')).toThrow()
    const request = vi.fn(async () => new Response(new Uint8Array(100)))
    vi.stubGlobal('fetch', request)
    try {
      const server = new Blossom(['https://example.org'], new AbortController().signal)
      await expect(server.download(file)).rejects.toThrow('Invalid blob')
      expect(request).toHaveBeenCalledWith('https://example.org/' + file.hash,
        expect.objectContaining({ credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' }))
      await expect(server.download({ ...file, size: 99 })).rejects.toThrow('Oversized')
    } finally { vi.unstubAllGlobals() }
  })
})
