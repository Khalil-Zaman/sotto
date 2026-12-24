import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { createECDH } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
// @ts-expect-error js
import { startRelay } from '../../tools/dev-relay.mjs'
import { sealBox } from '../crypto/box'
import { fromB64u, toB64u } from '../crypto/encoding'
import { generateIdentity } from '../crypto/identity'
import { newVapid, signNotice } from '../crypto/push'
import { deriveRoomKeys, newRoomSecret } from '../crypto/room'
import { sealEvent } from '../crypto/seal'
import { MemoryHub } from '../network/memory'
import { bringOnline, chatTexts, goOffline, makeDevice, newRoomRecord, sleep, until, type Device } from '../test/helpers'
import { Pusher } from './pusher'

const stops: (() => unknown)[] = []
beforeEach(() => {
  vi.resetModules()
  vi.stubGlobal('indexedDB', new IDBFactory())
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) })
  const target = () => ({ addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('window', { ...target() })
  vi.stubGlobal('document', { ...target(), visibilityState: 'visible' })
  vi.stubGlobal('location', { hash: '', origin: 'https://app.example', pathname: '/', search: '', reload() {} })
})
afterEach(async () => { for (const s of stops.splice(0).reverse()) await s(); vi.unstubAllGlobals(); vi.unstubAllEnvs() })
const pub = (d: Device) => d.self.identity.publicKey

it('a notification address nobody in the chat owns gets nothing once the key changes', async () => {
  const hub = new MemoryHub(), secret = newRoomSecret()
  const [a, b, c] = ['Ann', 'Bob', 'Cat'].map(n => makeDevice(n)) as [Device, Device, Device]
  for (const d of [a, b, c]) { await d.store.putRoom({ ...await newRoomRecord(secret), creator: pub(a) }); await bringOnline(d, hub, secret, { settleMs: 30 }); stops.push(() => goOffline(d)) }
  const id = a.engine!.roomId
  await until(() => a.engine!.status().online.length === 2)
  // Cat, before being removed, leaves a notification address signed by a throwaway identity in the chat's mailbox.
  const ghost = generateIdentity(), p256dh = createECDH('prime256v1')
  const sub = { endpoint: 'https://web.push.apple.com/x', p256dh: toB64u(p256dh.generateKeys()), auth: toB64u(crypto.getRandomValues(new Uint8Array(16))), vapid: await newVapid() }
  const notice = (ts: number) => signNotice(ghost, id, sub, ts)
  await a.engine!.savePushTarget(notice(Date.now()))
  await a.engine!.removeMember(pub(c))
  await until(() => c.engine!.out && b.engine!.getRoom().secret === a.engine!.getRoom().secret)
  const { buildRoomView } = await import('../messaging/view')
  const view = buildRoomView(a.engine!.getRoom(), await a.engine!.events(), pub(a))
  const sent: Uint8Array[] = []
  vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => { sent.push(fromB64u(JSON.parse(init.body as string).body)); return Response.json({ status: 201 }) })
  // skip exactly as AppController.pushInfo
  const pusher = new Pusher(a.engine!, 'https://f.example', 'https://app.example', () => ({ name: 'Ann',
    skip: (p: string) => !!view.members.find(m => m.pub === p)?.inactive || view.former.some(m => m.pub === p) }), { batch: 10, online: 10, retry: 10 })
  const e = await a.engine!.sendChat('secret, now Cat is gone')
  pusher.queued(e.id)
  await sleep(150)
  expect(sent).toEqual([])
  // Nor does one left there afterwards.
  await a.engine!.savePushTarget(notice(Date.now() + 1))
  pusher.queued((await a.engine!.sendChat('still secret')).id)
  await sleep(150)
  expect(sent).toEqual([])
})

async function controller(handover?: any) {
  const { AppController } = await import('./controller')
  const hub = new MemoryHub()
  return { hub, make: (h = hub) => new AppController(h.factory(), handover) }
}

it('someone who missed the change can use a new link, but only after saying so', async () => {
  const { hub, make } = await controller()
  const bobApp = make(); await bobApp.init(); stops.push(() => bobApp.shutdown())
  const bob = bobApp.getSnapshot().self!.identity.publicKey
  const a = makeDevice('Ann'), c = makeDevice('Cat'), secret = newRoomSecret()
  for (const d of [a, c]) { await d.store.putRoom({ ...await newRoomRecord(secret), creator: pub(a) }); await bringOnline(d, hub, secret, { settleMs: 30 }); stops.push(() => goOffline(d)) }
  const id = await bobApp.joinInvite({ secret, creator: pub(a) })
  await until(async () => (await a.store.roomEvents(id)).some(e => e.from === bob && e.type === 'profile'))
  await bobApp.shutdown()          // Bob's phone is off
  await a.engine!.removeMember(pub(c)); await sleep(200)
  const { AppController } = await import('./controller')
  const again = new AppController(hub.factory()); await again.init(); stops.push(() => again.shutdown())
  await sleep(300)
  const room = a.engine!.getRoom()
  // Ann sends the new link the app told her Bob will need
  await again.joinInvite({ secret: room.secret, roomId: id, lamport: room.lamport, creator: pub(a) })
  expect(again.getSnapshot().relink?.roomId).toBe(id)
  await again.answerRelink(false)
  expect(again.engine(id)!.getRoom().secret).toBe(secret)
  await again.joinInvite({ secret: room.secret, roomId: id, lamport: room.lamport, creator: pub(a) })
  await again.answerRelink(true)
  expect(again.getSnapshot().relink).toBeUndefined()
  await a.engine!.sendChat('can you see this?')
  await until(() => again.getSnapshot().rooms[0]!.messages.some(m => m.text === 'can you see this?'))
  // A link from someone who isn't in it leads nowhere, and the real one still brings him back.
  await again.joinInvite({ secret: newRoomSecret(), roomId: id, lamport: room.lamport, creator: pub(a) })
  await again.answerRelink(true)
  expect(again.engine(id)!.status().online).toEqual([])
  await again.joinInvite({ secret: room.secret, roomId: id, lamport: room.lamport, creator: pub(a) })
  await again.answerRelink(true)
  await a.engine!.sendChat('welcome back')
  await until(() => again.getSnapshot().rooms[0]!.messages.some(m => m.text === 'welcome back'))
  // An old link asks nothing and changes nothing.
  await again.joinInvite({ secret, creator: pub(a) })
  expect(again.getSnapshot().relink).toBeUndefined()
  expect(again.engine(id)!.getRoom().secret).toBe(room.secret)
})

it('a notification only names people this device knows are in the chat', async () => {
  vi.doMock('workbox-precaching', () => ({ cleanupOutdatedCaches() {}, createHandlerBoundToURL() {}, precacheAndRoute() {} }))
  vi.doMock('workbox-routing', () => ({ NavigationRoute: class {}, registerRoute() {} }))
  const { IdbStore } = await import('../storage/idb')
  const store = await IdbStore.open()
  const me = makeDevice('Bob'), cat = generateIdentity(), mum = generateIdentity(), first = newRoomSecret(), second = newRoomSecret()
  const room = { ...await newRoomRecord(first), secret: second, keys: [first], people: { [mum.publicKey]: 'Mum' } }
  await store.saveSelf(me.self); await store.putRoom(room)
  const handlers: Record<string, (e: any) => void> = {}, shown: any[] = []
  vi.stubGlobal('self', { __WB_MANIFEST: [], addEventListener: (t: string, h: any) => { handlers[t] = h }, clients: { matchAll: async () => [] }, navigator: {},
    registration: { scope: 'https://app.example/', showNotification: async (t: string, o: any) => void shown.push([t, o.body]), getNotifications: async () => [] } })
  vi.stubGlobal('navigator', { userAgent: 'AppleWebKit' })
  await import('../pwa/sw')
  const push = async (data: unknown) => { let p: Promise<unknown> = Promise.resolve(); handlers.push!({ data: { json: () => data }, waitUntil: (x: Promise<unknown>) => { p = x } }); await p }
  const forge = async (who: typeof cat, secret: string) => sealEvent({ v: 1, type: 'chat', room: room.id, from: who.publicKey, seq: 1, lamport: 1, ts: Date.now(), body: { text: 'I lost my phone, call +44 7000 000000' } }, who, (await deriveRoomKeys(secret)).encKey)
  await push({ r: room.id, n: 'Mum', t: 'Family', e: await forge(cat, first) })
  await push({ r: room.id, n: 'Mum', t: 'Family', e: await forge(generateIdentity(), first) })
  const any = newRoomSecret()
  await push({ r: room.id, n: 'Mum', t: 'Family', e: await forge(generateIdentity(), any), k: await sealBox(room.id, 'push', pub(me), any) })
  expect(shown).toEqual(Array(3).fill(['Sotto', 'New activity']))
  shown.length = 0
  await push({ r: room.id, n: 'Mum', t: 'Family', e: await forge(generateIdentity(), second) })
  await push({ r: room.id, n: 'Mummy', t: 'Family', e: await forge(mum, second) })
  const text = 'I lost my phone, call +44 7000 000000'
  expect(shown).toEqual([['Someone new in Family', text], ['Mum in Family', text]])
  await store.putRoom({ ...room, locked: true })
  await push({ r: room.id, n: 'Mum', t: 'Family', e: await forge(generateIdentity(), second) })
  expect(shown[2]).toEqual(['Sotto', 'New activity'])
})

it('moving to the Home Screen icon after the key changed misses nothing and never reuses a number', async () => {
  const relay = await startRelay({ port: 0 }); stops.push(() => relay.close())
  vi.stubEnv('VITE_MAILBOX_RELAY', relay.url)
  const { Mailbox } = await import('./mailbox'); const { provider } = await import('./mailConfig')
  const secret = newRoomSecret(), a = makeDevice('Ann'), c = makeDevice('Cat'), b = makeDevice('Bob')
  const boxes: any[] = []
  for (const d of [a, b, c]) { await d.store.putRoom({ ...await newRoomRecord(secret), creator: pub(a) }) }
  const hub = new MemoryHub()
  for (const d of [a, b, c]) { await bringOnline(d, hub, secret, { settleMs: 30 }); await d.engine!.configureMailbox(provider); stops.push(() => goOffline(d)) }
  await until(async () => new Set((await a.store.roomEvents(a.engine!.roomId)).filter(e => e.type === 'profile').map(e => e.from)).size === 3)
  const bobBox = new Mailbox(b.engine!, pub(b), () => undefined)
  await sleep(300)
  const icon = b.engine!.getRoom()
  let last
  for (let i = 0; i < 60; i++) last = await b.engine!.sendChat('safari ' + i)
  await until(async () => { bobBox.wake(); await sleep(600); return !!(await b.store.getEvent(last!.id))?.queuedUntil }, 15000, 'queued')
  bobBox.stop(); await goOffline(b)
  await until(async () => (await chatTexts(a, icon.id)).length === 60)
  await sleep(1100)
  await a.engine!.removeMember(pub(c)); await sleep(100)
  const annBoxes = [undefined, secret].map(old => new Mailbox(a.engine!, pub(a), () => undefined, {}, old)); boxes.push(...annBoxes)
  stops.push(() => boxes.forEach(x => x.stop()))
  await until(() => !!a.engine!.getRoom().noticed, 5000, 'noticed')
  await sleep(500)
  // Cat, removed, leaves junk at both addresses. It must not hold Bob up.
  const { mailboxKeys, signRelay } = await import('../crypto/mail')
  const { exchange, mailKind } = await import('../network/relay')
  for (const k of [secret, a.engine!.getRoom().secret]) {
    const { tag } = await mailboxKeys(k)
    const junk = await signRelay(mailKind, [['t', tag], ['expiration', String(Math.floor(Date.now() / 1000) + 9999)]], 'A'.repeat(200))
    await exchange(relay.url, tag, [junk], new AbortController().signal, 0)
  }
  // Home Screen icon opened: nobody online at once
  const h = { v: 1, at: Date.now(), key: b.self.identity.secretKey, receipts: true, profile: b.self.profile, rooms: [{ s: secret, q: icon.seq, l: icon.lamport, c: pub(a) }] }
  const { AppController } = await import('./controller')
  const app = new AppController(new MemoryHub().factory(), h as any); await app.init(); stops.push(() => app.shutdown())
  await until(() => !!app.engine(icon.id) && !app.engine(icon.id)!.recovering, 15000, 'recovered')
  const e = await app.engine(icon.id)!.sendChat('from the icon')
  expect(app.engine(icon.id)!.getRoom().secret).toBe(a.engine!.getRoom().secret)
  expect(e.seq).toBeGreaterThan(last!.seq)
  await until(() => app.getSnapshot().rooms[0]!.messages.filter(m => m.text.startsWith('safari')).length === 60, 5000, 'own messages')
}, 40000)
