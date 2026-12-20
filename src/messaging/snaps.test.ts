import { afterEach, describe, expect, it } from 'vitest'
import { concatBytes } from '../crypto/encoding'
import { deriveRoomKeys, newRoomSecret } from '../crypto/room'
import { MemoryHub } from '../network/memory'
import { isInnerEvent } from '../protocol/schema'
import { bringOnline, goOffline, makeDevice, until, type Device } from '../test/helpers'
import { decodeMedia, mediaView, sendMedia } from './media'

const devices: Device[] = []
afterEach(async () => { await Promise.all(devices.splice(0).map(goOffline)) })

async function room(names: string[]) {
  const hub = new MemoryHub()
  const secret = newRoomSecret()
  const { roomId } = await deriveRoomKeys(secret)
  const clock = { now: Date.now() }
  const people = names.map(n => makeDevice(n))
  devices.push(...people)
  for (const p of people) await bringOnline(p, hub, secret, { now: () => clock.now })
  const events = (d: Device) => d.store.roomEvents(roomId)
  const snaps = async (d: Device) => mediaView((await events(d)).filter(e => !e.gone), d.self.identity.publicKey,
    (await d.store.getRoom(roomId))!.openedDirect).snaps
  await until(async () => {
    for (const p of people) if ((await events(p)).filter(e => e.type === 'inbox').length < people.length) return false
    return true
  })
  return { people, events, snaps, clock, roomId }
}

const pub = (d: Device) => d.self.identity.publicKey
const media = new Uint8Array(30000).fill(7)

describe('direct snaps', () => {
  it('sends forward-secret snaps, keeps the opening private and removes one-time media from both ends', async () => {
    const { people: [a, b, c], events, snaps, clock } = await room(['A', 'B', 'C'])
    const sent = await sendMedia(a!.engine!, media, { mode: 'once', mime: 'image/jpeg', caption: 'for B', to: pub(b!) }, undefined, clock.now)
    expect((sent.inner!.body as { enc?: number }).enc).toBe(3)
    await until(async () => { const [x] = await snaps(b!); return !!x && x.data.length === x.parts.length })
    const [snap] = await snaps(b!)
    const opened = await b!.engine!.readDirect(snap!.from, snap!.to!, concatBytes(...decodeMedia(snap!)), snap!.enc)
    expect(opened.caption).toBe('for B')
    await b!.engine!.markOpened(snap!)

    // The sender learns about the opening, privately.
    await until(async () => (await snaps(a!))[0]?.opened.includes(pub(b!)) ?? false)
    await until(async () => (await events(c!)).some(e => e.type === 'opened'))
    const receipt = (await events(c!)).find(e => e.type === 'opened')!
    expect('target' in receipt.inner!.body).toBe(false)
    expect(JSON.stringify(receipt.inner!.body)).not.toContain(sent.id)

    // Both ends drop the media. The relaying member keeps ciphertext until expiry.
    const parts = (d: Device) => events(d).then(list => list.filter(e => e.type === 'part'))
    await until(async () => (await parts(a!)).every(e => e.gone))
    expect((await parts(b!)).every(e => e.gone)).toBe(true)
    expect((await snaps(b!))[0]!.opened).toEqual([pub(b!)])
    expect((await parts(c!)).some(e => !e.gone)).toBe(true)
  })

  it('rotates inbox keys daily and forgets them after a week', async () => {
    const { people: [a, b], snaps, clock, roomId } = await room(['A', 'B'])
    await sendMedia(a!.engine!, media, { mode: 'keep', mime: 'image/jpeg', caption: 'old', to: pub(b!) }, undefined, clock.now)
    await until(async () => { const [x] = await snaps(b!); return !!x && x.data.length === x.parts.length })
    const [snap] = await snaps(b!)
    const blob = concatBytes(...decodeMedia(snap!))
    const keys = async () => (await b!.store.getRoom(roomId))!.inboxKeys!.map(k => k.pub)
    const first = await keys()
    clock.now += 86_400_000
    await b!.engine!.markOpened(snap!) // any direct action rotates when due
    expect((await keys()).length).toBe(2)
    await expect(b!.engine!.readDirect(snap!.from, snap!.to!, blob, 3)).resolves.toBeTruthy()
    clock.now += 8 * 86_400_000
    await b!.engine!.expireAndPrune()
    expect(await keys()).not.toContain(first[0])
    await expect(b!.engine!.readDirect(snap!.from, snap!.to!, blob, 3)).rejects.toThrow()
  })
})

describe('room snaps', () => {
  it('removes a one-time snap only from the device that opened it', async () => {
    const { people: [a, b], events, snaps, clock } = await room(['A', 'B'])
    await sendMedia(a!.engine!, media, { mode: 'once', mime: 'image/jpeg', caption: 'everyone' }, undefined, clock.now)
    await until(async () => { const [x] = await snaps(b!); return !!x && x.data.length === x.parts.length })
    await b!.engine!.markOpened((await snaps(b!))[0]!)
    expect((await events(b!)).filter(e => e.type === 'part').every(e => e.gone)).toBe(true)
    await until(async () => (await snaps(a!))[0]?.opened.includes(pub(b!)) ?? false)
    expect((await events(a!)).filter(e => e.type === 'part').some(e => !e.gone)).toBe(true)
  })
})

describe('schema', () => {
  const id = 'A'.repeat(22)
  const base = { room: id, v: 2, from: 'A'.repeat(43), seq: 1, lamport: 1, ts: 100 }
  it('accepts private receipts and format 3 snaps only in their bounded shapes', () => {
    expect(isInnerEvent({ ...base, type: 'opened', body: { box: 'A'.repeat(360) } })).toBe(true)
    expect(isInnerEvent({ ...base, type: 'opened', body: { box: 'A'.repeat(601) } })).toBe(false)
    expect(isInnerEvent({ ...base, type: 'opened', body: { box: 'A'.repeat(360), target: id } })).toBe(false)
    const snap = { ...base, type: 'snap', body: { parts: [id], caption: '', mode: 'keep', mime: 'image/jpeg', to: 'B'.repeat(43), enc: 3 } }
    expect(isInnerEvent(snap)).toBe(true)
    expect(isInnerEvent({ ...snap, body: { ...snap.body, enc: 2 } })).toBe(false)
    expect(isInnerEvent({ ...snap, body: { ...snap.body, to: undefined } })).toBe(false)
    expect(isInnerEvent({ ...base, type: 'inbox', body: { key: 'A'.repeat(43), fs: true } })).toBe(true)
    expect(isInnerEvent({ ...base, type: 'inbox', body: { key: 'A'.repeat(43), fs: false } })).toBe(false)
  })
})
