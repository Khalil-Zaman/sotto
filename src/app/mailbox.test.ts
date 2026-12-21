import { afterEach, beforeEach, expect, it, vi } from 'vitest'
// @ts-expect-error plain JavaScript development tool
import { startRelay } from '../../tools/dev-relay.mjs'
import { randomBytes, toB64u } from '../crypto/encoding'
import { mailboxKeys, signRelay } from '../crypto/mail'
import { newRoomSecret } from '../crypto/room'
import { MemoryHub } from '../network/memory'
import { relayOrigins } from '../network/providers'
import { exchange, mailKind } from '../network/relay'
import type { RelayEvent } from '../protocol/schema'
import { bringOnline, chatTexts, goOffline, makeDevice, until, type Device } from '../test/helpers'

type Relay = { url: string; stored: RelayEvent[]; close: () => Promise<void> }
const start = (options: object = {}): Promise<Relay> => startRelay({ port: 0, ...options })

let running: Relay[] = []
let stops: (() => void)[] = []
let devices: Device[] = []
beforeEach(() => { vi.resetModules() })
afterEach(async () => {
  stops.forEach(stop => stop())
  for (const d of devices) await goOffline(d)
  await Promise.all(running.map(r => r.close()))
  running = []; stops = []; devices = []
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

/** Someone whose only route to anyone else is the configured relays. */
async function connect(name: string, secret: string) {
  const { Mailbox } = await import('./mailbox')
  const { provider } = await import('./mailConfig')
  const device = makeDevice(name)
  const engine = await bringOnline(device, new MemoryHub(), secret)
  devices.push(device)
  await engine.configureMailbox(provider)
  const box = new Mailbox(engine, device.self.identity.publicKey, () => undefined)
  stops.push(() => box.stop())
  return { device, engine, box }
}
const queued = async (d: Device, id: string) => !!(await d.store.getEvent(id))?.queuedUntil

it('reads every page when a relay returns fewer packets than asked, including ones sharing a second', async () => {
  const relay = await start({ maxLimit: 20 })
  running.push(relay)
  const { tag } = await mailboxKeys(newRoomSecret())
  const now = Math.floor(Date.now() / 1000)
  for (let i = 0; i < 130; i++) {
    const e = await signRelay(mailKind, [['t', tag], ['expiration', String(now + 60)]], toB64u(randomBytes(40)))
    relay.stored.push({ ...e, created_at: now - Math.floor(i / 7) })
  }
  const { incoming, complete } = await exchange(relay.url, tag, [], new AbortController().signal, now - 1000)
  expect(complete).toBe(true)
  expect(incoming).toHaveLength(130)
})

it('delivers through whichever relay is up, and fills in the other when it returns', async () => {
  const [one, two] = [await start(), await start()]
  running.push(two)
  vi.stubEnv('VITE_MAILBOX_RELAY', one.url + ',' + two.url)
  await one.close()
  const secret = newRoomSecret()
  const a = await connect('Alice', secret)
  const sent = await a.engine.sendChat('one relay is down')
  await until(() => queued(a.device, sent.id))
  await until(() => a.box.status === 'Connected')
  const b = await connect('Bob', secret)
  await until(async () => (await chatTexts(b.device, b.engine.roomId)).includes('one relay is down'))

  const back = await start({ port: Number(new URL(one.url).port) })
  running.push(back)
  a.box.resume()
  await until(() => back.stored.length >= 3) // profile, inbox key and the message
  // The copy survives the other relay disappearing, for someone new.
  await two.close()
  running = [back]
  const c = await connect('Carol', secret)
  await until(async () => (await chatTexts(c.device, c.engine.roomId)).includes('one relay is down'))
})

it('delivers a packet once although both relays return it', async () => {
  running.push(await start(), await start())
  vi.stubEnv('VITE_MAILBOX_RELAY', running.map(r => r.url).join(','))
  const secret = newRoomSecret()
  const a = await connect('Alice', secret)
  const sent = await a.engine.sendChat('hello')
  await until(() => running.every(r => r.stored.length >= 3))
  await until(() => queued(a.device, sent.id))
  const b = await connect('Bob', secret)
  await until(() => b.box.status === 'Connected')
  expect(await chatTexts(b.device, b.engine.roomId)).toEqual(['hello'])
  expect(b.engine.stats.duplicates).toBe(0)
})

it('signs a late retry again, so people who polled during the outage still ask for it', async () => {
  const gone = await start()
  await gone.close()
  vi.stubEnv('VITE_MAILBOX_RELAY', gone.url)
  const a = await connect('Alice', newRoomSecret())
  const sent = await a.engine.sendChat('late')
  await until(() => a.box.status.startsWith('Relay unavailable'))
  expect(await queued(a.device, sent.id)).toBe(false)

  const real = Date.now
  vi.spyOn(Date, 'now').mockImplementation(() => real() + 20 * 60_000)
  const relay = await start({ port: Number(new URL(gone.url).port) })
  running.push(relay)
  a.box.resume()
  const deadline = real() + 4000
  while (!await queued(a.device, sent.id) && real() < deadline) await new Promise(r => setTimeout(r, 20))
  expect(relay.stored.length).toBeGreaterThanOrEqual(3)
  for (const e of relay.stored) expect(e.created_at).toBeGreaterThan(Date.now() / 1000 - 60)
})

it('accepts a short list of distinct secure relays only', () => {
  expect(relayOrigins(undefined)).toEqual([])
  expect(relayOrigins('wss://a.example, wss://b.example,wss://a.example')).toEqual(['wss://a.example', 'wss://b.example'])
  expect(() => relayOrigins('wss://a.example,ws://b.example')).toThrow()
  expect(() => relayOrigins([1, 2, 3, 4, 5, 6].map(i => `wss://r${i}.example`).join(','))).toThrow('five')
})
