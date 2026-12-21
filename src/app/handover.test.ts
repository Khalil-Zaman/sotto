import { afterEach, beforeEach, expect, it, vi } from 'vitest'
// @ts-expect-error plain JavaScript development tool
import { startRelay } from '../../tools/dev-relay.mjs'
import { randomBytes, toB64u } from '../crypto/encoding'
import { handoverHash, readHandover, signClaim, verifyClaim } from '../crypto/handover'
import { generateIdentity } from '../crypto/identity'
import { newRoomSecret } from '../crypto/room'
import { MemoryHub } from '../network/memory'
import { isMailPacket, type Handover } from '../protocol/schema'
import { mailboxKeys, pack, signRelay } from '../crypto/mail'
import { exchange, mailKind } from '../network/relay'
import type { Profile } from '../storage/types'
import { bringOnline, chatTexts, goOffline, makeDevice, newRoomRecord, until, type Device } from '../test/helpers'

const devices: Device[] = []
const stops: (() => unknown)[] = []
beforeEach(() => { vi.resetModules() })
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop()
  for (const d of devices.splice(0)) await goOffline(d)
  vi.unstubAllEnvs()
})
const profile = { name: 'Bob', emoji: '🦊', color: '#3b82f6' }
const newClaim = (ts: number) => ({ id: toB64u(randomBytes(16)), ts })

it('round-trips through the icon address and rejects anything malformed', () => {
  const h: Handover = { v: 1, at: 5, key: generateIdentity().secretKey, profile, receipts: true, rooms: [{ s: newRoomSecret(), q: 3, l: 9, t: 'Family 🎄' }] }
  expect(readHandover(handoverHash(h))).toEqual(h)
  for (const bad of ['', '#move=', '#move=!!', '#join=' + handoverHash(h).slice(6), handoverHash(h).slice(0, -9),
    handoverHash({ ...h, key: 'short' }), handoverHash({ ...h, rooms: [{ s: 'x', q: 1, l: 1 }] }), handoverHash({ ...h, extra: 1 } as Handover)])
    expect(readHandover(bad)).toBeUndefined()
  const me = generateIdentity()
  const claim = signClaim(me, 'room', newClaim(1).id, 7)
  expect(verifyClaim('room', claim)).toBe(true)
  expect(verifyClaim('other', claim)).toBe(false)
  expect(verifyClaim('room', { ...claim, ts: 8 })).toBe(false)
})

it('continues with nobody else online, reuses no number, and pauses the old copy', async () => {
  const relay = await startRelay({ port: 0 })
  stops.push(() => relay.close())
  vi.stubEnv('VITE_MAILBOX_RELAY', relay.url)
  const { Mailbox } = await import('./mailbox')
  const { provider } = await import('./mailConfig')
  const secret = newRoomSecret()
  const open = async (device: Device, hooks: object = {}, deps: object = {}) => {
    devices.push(device)
    const engine = await bringOnline(device, new MemoryHub(), secret, deps)
    if (!engine.recovering && !engine.getRoom().mailbox) await engine.configureMailbox(provider)
    const box = new Mailbox(engine, device.self.identity.publicKey, () => undefined, { self: () => device.self, ...hooks })
    stops.unshift(() => box.stop())
    return { engine, box }
  }
  const alice = makeDevice('Alice')
  const a = await open(alice)
  const hi = await a.engine.sendChat('hi Bob')
  await until(async () => !!(await alice.store.getEvent(hi.id))?.queuedUntil)
  const browser = makeDevice('Bob')
  const moved = vi.fn()
  const b = await open(browser, { moved })
  await until(async () => (await chatTexts(browser, b.engine.roomId)).length === 1)
  await b.engine.sendChat('hi from Safari')
  const snapshot = b.engine.getRoom()
  browser.self = { ...browser.self, profile: { ...browser.self.profile, name: 'Bobby' } }
  await b.engine.publishProfile()
  // Sent after the icon was made, so the icon's numbers are out of date.
  const late = await b.engine.sendChat('one more from Safari')
  await until(async () => !!(await browser.store.getEvent(late.id))?.queuedUntil)

  const app = makeDevice('Bob')
  app.self = { ...app.self, identity: browser.self.identity, claim: newClaim(Date.now()) }
  await app.store.putRoom({ ...await newRoomRecord(secret), seq: snapshot.seq, lamport: snapshot.lamport,
    recovering: 'syncing', handoverAt: Date.now(), mailbox: { provider: provider!, after: snapshot.seq } })
  const c = await open(app, {}, { adoptProfile: async (profile: Profile) => { app.self = { ...app.self, profile } } })
  await expect(c.engine.sendChat('too early')).rejects.toThrow()
  await until(() => !c.engine.recovering)
  expect(await chatTexts(app, c.engine.roomId)).toEqual(['hi Bob', 'hi from Safari', 'one more from Safari'])
  // Renamed after the icon was made: the app takes the new name and never announces the old one.
  expect(app.self.profile.name).toBe('Bobby')
  const next = await c.engine.sendChat('hi from the app')
  expect(next.seq).toBeGreaterThan(late.seq)
  await until(async () => !!(await app.store.getEvent(next.id))?.queuedUntil)
  a.box.resume()
  await until(async () => (await chatTexts(alice, a.engine.roomId)).includes('hi from the app'))
  expect(new Set((await a.engine.events()).map(e => e.from)).size).toBe(2)
  expect(a.engine.stats.rejected).toEqual({})
  const names = (await a.engine.events()).filter(e => e.type === 'profile' && e.from === app.self.identity.publicKey)
    .sort((x, y) => x.seq - y.seq).map(e => (e.inner!.body as Profile).name)
  // Only the newest name has to be on the relays, so Alice may have missed the first.
  expect(names.filter(n => n === 'Bobby')).toHaveLength(1)
  expect(names.at(-1)).toBe('Bobby')

  expect(moved).not.toHaveBeenCalled()
  await until(() => !!c.engine.getRoom().claimSent)
  b.box.resume()
  await until(() => moved.mock.calls.length > 0)
  b.engine.yield()
  await expect(b.engine.sendChat('stale')).rejects.toThrow()
})

it('every host sends the same policy, which lets the icon carry chats', async () => {
  const { readFileSync } = await import('node:fs')
  for (const file of ['vercel.json', 'public/_headers', 'vite.config.ts']) expect(readFileSync(file, 'utf8')).toContain("manifest-src 'self' data:")
})

/** Bob's second copy, continuing in a room with only a relay to ask. */
async function continuing(handoverAt: number, env: Record<string, string> = {}) {
  const relay = await startRelay({ port: 0 })
  stops.push(() => relay.close())
  vi.stubEnv('VITE_MAILBOX_RELAY', relay.url)
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v)
  const { Mailbox } = await import('./mailbox')
  const { provider } = await import('./mailConfig')
  const secret = newRoomSecret()
  const app = makeDevice('Bob')
  const start = async () => {
    devices.push(app)
    await app.store.putRoom({ ...await newRoomRecord(secret), seq: 3, lamport: 5, recovering: 'syncing', handoverAt, mailbox: { provider: provider!, after: 3 } })
    const engine = await bringOnline(app, new MemoryHub(), secret)
    const box = new Mailbox(engine, app.self.identity.publicKey, () => undefined, { self: () => app.self })
    stops.unshift(() => box.stop())
    return engine
  }
  return { relay, secret, app, start }
}

it('leaves a gap when the relays may have dropped what the other copy sent', async () => {
  const recent = await (await continuing(Date.now())).start()
  await until(() => !recent.recovering)
  expect((await recent.sendChat('hi')).seq).toBeLessThan(20)
  vi.resetModules()
  const old = await (await continuing(Date.now() - 21 * 86400000)).start()
  await until(() => !old.recovering)
  expect((await old.sendChat('hi')).seq).toBeGreaterThan(100_000)
})

it.each(['Alice', 'Bob'])('a photo from %s that will not download does not block sending', async (from) => {
  const { relay, secret, app, start } = await continuing(Date.now(), { VITE_BLOSSOM_ORIGIN: 'http://127.0.0.1:9' })
  const sender = makeDevice(from)
  if (from === 'Bob') sender.self = app.self
  devices.push(sender)
  const a = await bringOnline(sender, new MemoryHub(), secret)
  for (let i = 0; i < 9; i++) await a.sendChat('direct only')
  const photo = await a.publish('snap', { parts: [toB64u(randomBytes(16))], mime: 'image/jpeg', mode: 'day', caption: '' }, { exp: Date.now() + 86400000 })
  const { tag, key } = await mailboxKeys(secret)
  const packet = { v: 1 as const, until: photo.exp!, event: photo.sealed!, file: { key: toB64u(randomBytes(32)), hash: 'ab'.repeat(32), size: 1000 } }
  expect(isMailPacket(packet)).toBe(true)
  await exchange(relay.url, tag, [await signRelay(mailKind, [['t', tag], ['expiration', String(Math.floor(photo.exp! / 1000))]],
    toB64u(await pack(packet, key)))], new AbortController().signal, 0)
  const engine = await start()
  await until(() => !engine.recovering, 8000)
  const next = await engine.sendChat('still works')
  if (from === 'Bob') expect(next.seq).toBeGreaterThan(photo.seq)
}, 12000)
