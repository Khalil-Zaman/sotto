import { afterEach, beforeEach, expect, it, vi } from 'vitest'
// @ts-expect-error plain JavaScript development tool
import { startRelay } from '../../tools/dev-relay.mjs'
import { newRoomSecret } from '../crypto/room'
import { MemoryHub } from '../network/memory'
import type { RelayEvent } from '../protocol/schema'
import { bringOnline, chatTexts, goOffline, makeDevice, newRoomRecord, sleep, until, type Device } from '../test/helpers'

let stops: (() => unknown)[] = []
beforeEach(() => { vi.resetModules() })
afterEach(async () => {
  for (const stop of stops) await stop()
  stops = []
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})
const pub = (d: Device) => d.self.identity.publicKey

/** People whose only route to each other is a relay. Mailboxes follow the key, as the app's controller makes them. */
async function setup(names: string[]) {
  const relay = await startRelay({ port: 0 }) as { url: string; stored: RelayEvent[]; close: () => Promise<void> }
  vi.stubEnv('VITE_MAILBOX_RELAY', relay.url)
  const { Mailbox } = await import('./mailbox')
  const { provider } = await import('./mailConfig')
  const secret = newRoomSecret()
  const people = names.map(n => makeDevice(n))
  const boxes = new Map<Device, { key: string; stop: () => void; status: () => string }>()
  const open = async (d: Device) => {
    const engine = await bringOnline(d, new MemoryHub(), secret, { settleMs: 10 })
    await engine.configureMailbox(provider)
    const follow = () => {
      const { secret: now, keys = [] } = engine.getRoom()
      if (boxes.get(d)?.key === now + keys.length) return
      boxes.get(d)?.stop()
      boxes.delete(d)
      if (engine.out) return
      const all = [undefined, ...keys.slice(-3)].map(old => new Mailbox(engine, pub(d), () => undefined, {}, old))
      boxes.set(d, { key: now + keys.length, stop: () => all.forEach(b => b.stop()), status: () => all.map(b => b.status).join() })
      wake.set(d, () => all.forEach(b => b.resume()))
    }
    follow()
    closing.set(d, engine.subscribe(follow))
    return engine
  }
  const closing = new Map<Device, () => void>()
  const wake = new Map<Device, () => void>()
  const close = async (d: Device) => {
    closing.get(d)?.()
    boxes.get(d)?.stop()
    boxes.delete(d)
    wake.delete(d)
    await goOffline(d)
  }
  stops.push(async () => { for (const p of people) await close(p) }, () => relay.close())
  for (const p of people) {
    await p.store.putRoom({ ...await newRoomRecord(secret), creator: pub(people[0]!) })
    await open(p)
  }
  const id = people[0]!.engine!.roomId
  const poll = (check: () => Promise<boolean> | boolean, label: string) => until(async () => {
    if (await check()) return true
    wake.forEach(w => w())
    await sleep(400) // a mailbox starts 200 ms after it is woken
    return false
  }, 8000, label)
  const knows = async (d: Device, n: number) => new Set((await d.store.roomEvents(id)).filter(e => e.type === 'profile').map(e => e.from)).size === n
  await poll(async () => (await Promise.all(people.map(p => knows(p, names.length)))).every(Boolean), 'everyone')
  return { people, id, open, close, poll, relay, secret }
}
const later = (days: number) => {
  const real = Date.now.bind(Date), by = days * 86400_000
  vi.spyOn(Date, 'now').mockImplementation(() => real() + by)
}

it('someone away hears of a new key at the old address, and what they wrote there still arrives', async () => {
  const { people: [a, b, c], id, open, close, poll } = await setup(['Ann', 'Bob', 'Cat'])
  await close(c!)
  await close(b!)
  await a!.engine!.removeMember(pub(c!))
  await a!.engine!.sendChat('after')
  await poll(() => !!a!.engine!.getRoom().noticed, 'the change to be left there')
  // Bob writes before his phone has heard, then catches up.
  const engine = await open(b!)
  await engine.sendChat('from Bob')
  await poll(async () => (await chatTexts(b!, id)).includes('after'), 'Bob to follow')
  expect(engine.getRoom().secret).toBe(a!.engine!.getRoom().secret)
  await poll(async () => (await chatTexts(a!, id)).includes('from Bob'), 'Bob’s message')

  // Cat's app stops as soon as it hears.
  await open(c!)
  await poll(() => c!.engine!.out, 'Cat to be told')
  expect(await chatTexts(c!, id)).not.toContain('after')
})

it('nothing a removed person leaves at the old address gets in', async () => {
  const { people: [a, b, c], id, close, poll, relay } = await setup(['Ann', 'Bob', 'Cat'])
  await close(c!)
  await a!.engine!.removeMember(pub(c!))
  await poll(() => b!.engine!.getRoom().secret === a!.engine!.getRoom().secret, 'Bob to follow')
  // An app that ignores the change, and carries on under the old key.
  const { Mailbox } = await import('./mailbox')
  const { provider } = await import('./mailConfig')
  const rogue = await bringOnline(c!, new MemoryHub(), c!.self && (await c!.store.getRoom(id))!.secret)
  vi.spyOn(rogue, 'receiveMail').mockResolvedValue(undefined)
  await rogue.configureMailbox(provider)
  const box = new Mailbox(rogue, pub(c!), () => undefined)
  const before = relay.stored.length
  await rogue.sendChat('still here')
  await poll(async () => { box.resume(); return relay.stored.length > before && box.status === 'Connected' }, 'it to be posted')
  let rounds = 0
  await poll(() => ++rounds > 4, 'both to look')
  box.stop()
  for (const d of [a!, b!]) expect(await chatTexts(d, id)).not.toContain('still here')
}, 20_000)

it('is still there for someone back after three weeks', async () => {
  const { people: [a, b, c], open, close, poll } = await setup(['Ann', 'Bob', 'Cat'])
  await close(b!)
  await close(c!)
  await a!.engine!.removeMember(pub(c!))
  await poll(() => !!a!.engine!.getRoom().noticed, 'the change to be left there')
  await close(a!)
  later(21) // relays dropped the first copy long ago
  await open(a!)
  const first = a!.engine!.getRoom().noticed
  await poll(() => JSON.stringify(a!.engine!.getRoom().noticed) !== JSON.stringify(first), 'it to be left again')
  await open(b!)
  await poll(() => b!.engine!.getRoom().secret === a!.engine!.getRoom().secret, 'Bob to follow')
})
