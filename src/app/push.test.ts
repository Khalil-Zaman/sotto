import { createECDH, createDecipheriv, createPublicKey, hkdfSync, verify } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
// @ts-expect-error plain JavaScript development tool
import { startRelay } from '../../tools/dev-relay.mjs'
// @ts-expect-error plain JavaScript function
import { allowed, forward } from '../../push-forwarder/api/push.js'
import { bufferSource, fromB64u, fromUtf8, toB64u, utf8 } from '../crypto/encoding'
import { generateIdentity } from '../crypto/identity'
import { encryptPush, newVapid, signNotice, vapidHeader, verifyNotice } from '../crypto/push'
import { newRoomSecret } from '../crypto/room'
import { Blossom } from '../network/blossom'
import { MemoryHub } from '../network/memory'
import { isPushNotice, isPushPayload, type PushSub, type SealedEvent } from '../protocol/schema'
import { bringOnline, goOffline, makeDevice, until, type Device } from '../test/helpers'
import { Pusher } from './pusher'

const devices: Device[] = []
const stops: (() => unknown)[] = []
beforeEach(() => { vi.resetModules(); vi.stubGlobal('document', { visibilityState: 'visible' }) })
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop()
  for (const d of devices.splice(0)) await goOffline(d)
  vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks()
})

/** A browser subscription whose private half stays here, decrypted with Node's own crypto. */
async function subscription(endpoint = 'https://web.push.apple.com/x') {
  const ecdh = createECDH('prime256v1')
  const pub = ecdh.generateKeys()
  const auth = crypto.getRandomValues(new Uint8Array(16))
  const sub: PushSub = { endpoint, p256dh: toB64u(pub), auth: toB64u(auth), vapid: await newVapid() }
  const open = (body: Uint8Array) => {
    const sender = body.slice(21, 86)
    const root = hkdfSync('sha256', ecdh.computeSecret(sender), auth, Buffer.concat([Buffer.from('WebPush: info\0'), pub, sender]), 32)
    const derive = (info: string, n: number) => Buffer.from(hkdfSync('sha256', Buffer.from(root), body.slice(0, 16), info, n))
    const cipher = createDecipheriv('aes-128-gcm', derive('Content-Encoding: aes128gcm\0', 16), derive('Content-Encoding: nonce\0', 12))
    cipher.setAuthTag(body.slice(-16))
    const plain = Buffer.concat([cipher.update(body.slice(86, -16)), cipher.final()])
    expect(plain.at(-1)).toBe(2)
    return JSON.parse(plain.subarray(0, -1).toString()) as unknown
  }
  return { sub, open }
}

it('matches the RFC 8291 example', async () => {
  const pub = fromB64u('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8')
  const jwk = { kty: 'EC', crv: 'P-256', x: toB64u(pub.slice(1, 33)), y: toB64u(pub.slice(33)) }
  const ecdh = { name: 'ECDH', namedCurve: 'P-256' }
  const body = await encryptPush({
    p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  }, utf8('When I grow up, I want to be a watermelon'), {
    salt: fromB64u('DGv6ra1nlYgDCS1FRnbzlw'),
    pair: {
      publicKey: await crypto.subtle.importKey('raw', bufferSource(pub), ecdh, true, []),
      privateKey: await crypto.subtle.importKey('jwk', { ...jwk, d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' }, ecdh, false, ['deriveBits']),
    },
  })
  expect(toB64u(body)).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN')
})

it('signs a VAPID header Node accepts, for the right push service', async () => {
  const { sub } = await subscription()
  const [, head, claims, sig] = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=/.exec(await vapidHeader(sub, 'https://app.example'))!
  const point = fromB64u(sub.vapid.pub)
  const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: toB64u(point.slice(1, 33)), y: toB64u(point.slice(33)) } })
  expect(verify('sha256', Buffer.from(`${head}.${claims}`), { key, dsaEncoding: 'ieee-p1363' }, fromB64u(sig!))).toBe(true)
  expect(JSON.parse(fromUtf8(fromB64u(claims!)))).toMatchObject({ aud: 'https://web.push.apple.com', sub: 'https://app.example' })
})

it('rejects a notice someone else altered, or one from another room', async () => {
  const { sub } = await subscription()
  const notice = signNotice(generateIdentity(), 'room-a', sub, 5)
  expect(isPushNotice(notice)).toBe(true)
  expect(verifyNotice('room-a', notice)).toBe(true)
  expect(verifyNotice('room-b', notice)).toBe(false)
  expect(verifyNotice('room-a', { ...notice, sub: { ...sub, endpoint: 'https://evil.example/x' } })).toBe(false)
  expect(isPushNotice({ ...notice, sub: { ...sub, endpoint: 'javascript:alert(1)' } })).toBe(false)
  expect(isPushPayload({ r: 'x', n: 'Alice' })).toBe(false)
})

it('forwards only to known push services, only for the app', async () => {
  for (const ok of ['https://fcm.googleapis.com/fcm/send/a', 'https://web.push.apple.com/a', 'https://updates.push.services.mozilla.com/wpush/v2/a', 'https://db5p.notify.windows.com/w/?token=a'])
    expect(allowed(ok)).toBe(true)
  for (const bad of ['http://fcm.googleapis.com/a', 'https://fcm.googleapis.com.evil.example/a', 'https://fcm.googleapis.com:8443/a',
    'https://user@web.push.apple.com/a', 'https://169.254.169.254/latest', 'http://localhost/a', 'nope'])
    expect(allowed(bad)).toBe(false)
  const { sub } = await subscription()
  const upstream = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 201 }))
  vi.stubGlobal('fetch', upstream)
  const post = async (origin: string, patch = {}) => forward(new Request('https://f.example/', { method: 'POST', headers: { origin },
    body: JSON.stringify({ endpoint: sub.endpoint, authorization: await vapidHeader(sub, 'https://app.example'), body: 'AAAA', ...patch }) }),
    { origin: 'https://app.example' }) as Promise<Response>
  expect((await post('https://other.example')).status).toBe(403)
  expect((await post('https://app.example', { endpoint: 'https://evil.example/' })).status).toBe(400)
  expect((await post('https://app.example', { body: 'A'.repeat(9000) })).status).toBe(413)
  expect(upstream).not.toHaveBeenCalled()
  const ok = await post('https://app.example')
  expect(await ok.json()).toEqual({ status: 201 })
  expect(upstream.mock.calls[0]![1].redirect).toBe('manual')
})

async function pair() {
  const relay = await startRelay({ port: 0 })
  stops.push(() => relay.close())
  vi.stubEnv('VITE_MAILBOX_RELAY', relay.url)
  const { Mailbox } = await import('./mailbox')
  const { provider } = await import('./mailConfig')
  const secret = newRoomSecret()
  const join = async (name: string, hub: MemoryHub, hooks: object = {}) => {
    const device = makeDevice(name)
    devices.push(device)
    const engine = await bringOnline(device, hub, secret)
    await engine.configureMailbox(provider)
    const box = new Mailbox(engine, device.self.identity.publicKey, () => undefined, { self: () => device.self, ...hooks })
    stops.unshift(() => box.stop())
    return { device, engine, box }
  }
  return join
}
/** Record what reaches the forwarder; everything else (relays) is untouched. */
function forwarder(status = 201) {
  const sent: { endpoint: string; body: Uint8Array }[] = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    const { endpoint, body } = JSON.parse(init.body as string) as { endpoint: string; body: string }
    sent.push({ endpoint, body: fromB64u(body) })
    return Response.json({ status })
  }))
  return sent
}
const timing = { batch: 20, online: 150, retry: 20 }
const info = () => ({ name: 'Alice', skip: () => false })

it('shares an address through the relay, sends one buzz per batch, and stops when withdrawn', async () => {
  const join = await pair()
  const { sub, open } = await subscription()
  let push: PushSub | undefined = sub
  const bob = await join('Bob', new MemoryHub(), { push: () => push })
  await until(() => !!bob.engine.getRoom().pushSent)
  let pusher: Pusher | undefined
  const alice = await join('Alice', new MemoryHub(), { queued: (id: string) => pusher!.queued(id) })
  pusher = new Pusher(alice.engine, 'https://f.example', 'https://app.example', info, timing)
  stops.unshift(() => pusher!.stop())
  await until(() => alice.engine.getRoom().pushTargets?.length === 1)
  const sent = forwarder()
  await alice.engine.sendChat('one')
  await alice.engine.sendChat('two')
  await until(() => sent.length > 0)
  await new Promise(r => setTimeout(r, 100))
  expect(sent).toHaveLength(1)
  const payload = open(sent[0]!.body)
  expect(isPushPayload(payload)).toBe(true)
  const last = (await alice.engine.events()).filter(e => e.type === 'chat').sort((a, b) => b.seq - a.seq)[0]!
  expect((payload as { e: SealedEvent }).e.id).toBe(last.id)

  push = undefined
  bob.box.repush()
  await until(() => bob.engine.getRoom().pushSent?.endpoint === '')
  alice.box.resume()
  await until(() => alice.engine.getRoom().pushTargets?.[0]?.sub === null)
  await alice.engine.sendChat('three')
  await new Promise(r => setTimeout(r, 500))
  expect(sent).toHaveLength(1)
})

it('sending and leaving straight away still uploads and buzzes, once', async () => {
  const join = await pair()
  const { sub } = await subscription()
  const bob = await join('Bob', new MemoryHub(), { push: () => sub })
  await until(() => !!bob.engine.getRoom().pushSent) // or Alice may look too early, and not again for 30 seconds
  let pusher: Pusher | undefined
  const alice = await join('Alice', new MemoryHub(), { queued: (id: string) => pusher!.queued(id) })
  pusher = new Pusher(alice.engine, 'https://f.example', 'https://app.example', info, timing)
  stops.unshift(() => pusher!.stop())
  await until(() => alice.engine.getRoom().pushTargets?.length === 1)
  const sent = forwarder()
  await alice.engine.sendChat('bye')
  vi.stubGlobal('document', { visibilityState: 'hidden' })
  alice.box.hurry()
  alice.box.hurry()
  pusher.hurry()
  await until(() => sent.length > 0)
  await new Promise(r => setTimeout(r, 400))
  expect(sent).toHaveLength(1)
})

it('does not buzz a connected device that confirmed the message, and forgets a dead address', async () => {
  const hub = new MemoryHub()
  const secret = newRoomSecret()
  const [a, b] = [makeDevice('Alice'), makeDevice('Bob')]
  devices.push(a, b)
  const alice = await bringOnline(a, hub, secret)
  await bringOnline(b, hub, secret)
  const pub = b.self.identity.publicKey
  await until(() => alice.status().online.length === 1)
  await alice.savePushTarget(signNotice(b.self.identity, alice.roomId, (await subscription()).sub, 1))
  const pusher = new Pusher(alice, 'https://f.example', 'https://app.example', info, timing)
  stops.unshift(() => pusher.stop())
  const sent = forwarder(410)
  const first = await alice.sendChat('here already')
  await until(() => alice.reached(pub, first.id))
  pusher.queued(first.id)
  await new Promise(r => setTimeout(r, 300))
  expect(sent).toHaveLength(0)
  await goOffline(b)
  await until(() => alice.status().online.length === 0)
  pusher.queued((await alice.sendChat('gone')).id)
  await until(() => sent.length === 1)
  await until(() => alice.getRoom().pushTargets?.length === 0)
})

it('reads a photo from whichever server still has it', async () => {
  const files = new Map<string, Uint8Array>()
  const up = new Set(['https://one.example', 'https://two.example'])
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    const { origin, pathname } = new URL(input)
    if (!up.has(origin)) throw TypeError('down')
    const id = origin + pathname
    if (init.method === 'PUT') {
      const bytes = new Uint8Array(init.body as ArrayBuffer)
      files.set(id, bytes)
      return Response.json({ sha256: pathname.slice(1), size: bytes.length })
    }
    if (init.method === 'DELETE') return new Response(null, { status: files.delete(id) ? 204 : 404 })
    return files.has(id) ? new Response(files.get(id) as Uint8Array<ArrayBuffer>) : new Response(null, { status: 404 })
  }))
  const blossom = new Blossom(['https://one.example', 'https://two.example'], new AbortController().signal)
  const jobs: { hash: string; seed: string; until: number }[] = []
  const file = await blossom.upload([{ v: 2, id: 'x', r: 'r', n: 'n', c: 'photo' }], 9, async j => { jobs.push(j) })
  await until(() => files.size === 2)
  files.delete('https://one.example/' + file.hash)
  expect(await blossom.download(file)).toMatchObject([{ c: 'photo' }])
  up.delete('https://one.example')
  expect(await blossom.download(file)).toMatchObject([{ c: 'photo' }])
  // A server that couldn't be reached keeps the deletion queued.
  expect(await blossom.remove(jobs[0]!)).toBe(false)
  up.add('https://one.example')
  expect(await blossom.remove(jobs[0]!)).toBe(true)
  expect(files.size).toBe(0)
  await expect(blossom.download(file)).rejects.toThrow()
})
