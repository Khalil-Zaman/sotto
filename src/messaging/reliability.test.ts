import { expect, it } from 'vitest'
import { deriveRoomKeys, newRoomSecret } from '../crypto/room'
import { sealEvent } from '../crypto/seal'
import { MemoryHub } from '../network/memory'
import { LIMITS } from '../protocol/schema'
import { bringOnline, chatTexts, goOffline, makeDevice, newRoomRecord, sleep, until, type Device } from '../test/helpers'
import { deviceCompatibility } from './compatibility'
import type { RoomEngine } from './engine'
import { buildRoomView } from './view'

async function chatAt(device: Device, secret: string, lamport: number, seq = 1) {
  const { encKey, roomId } = await deriveRoomKeys(secret)
  return sealEvent({ v: 1, type: 'chat', room: roomId, from: device.self.identity.publicKey, seq, lamport,
    ts: Date.now(), body: { text: 'jump' } }, device.self.identity, encKey)
}

const view = async (e: RoomEngine) => buildRoomView(e.getRoom(), await e.events(), e.localDevice.person,
  new Set(e.status().online.map(p => p.pub)))

it('rejects an implausible clock jump, so one member cannot stop a room from sending', async () => {
  const hub = new MemoryHub(), secret = newRoomSecret()
  const alice = makeDevice('Alice'), bob = makeDevice('Bob'), mallory = makeDevice('Mallory')
  const a = await bringOnline(alice, hub, secret), b = await bringOnline(bob, hub, secret)
  await a.receiveMail([await chatAt(mallory, secret, Number.MAX_SAFE_INTEGER)])
  expect(a.stats.rejected['clock-jump']).toBe(1)
  await a.sendChat('still works')
  await until(async () => (await chatTexts(bob, b.roomId)).includes('still works'))
  await goOffline(alice); await goOffline(bob)
})

it('accepts a member who is far ahead and keeps sending even at the clock ceiling', async () => {
  const secret = newRoomSecret(), alice = makeDevice('Alice'), carol = makeDevice('Carol')
  const a = await bringOnline(alice, new MemoryHub(), secret)
  await a.receiveMail([await chatAt(carol, secret, LIMITS.lamportJump)])
  expect(await chatTexts(alice, a.roomId)).toEqual(['jump'])
  await goOffline(alice)
  const room = (await alice.store.getRoom(a.roomId))!
  await alice.store.putRoom({ ...room, lamport: Number.MAX_SAFE_INTEGER })
  const again = await bringOnline(alice, new MemoryHub(), secret)
  await expect(again.sendChat('at the ceiling')).resolves.toBeTruthy()
  await goOffline(alice)
})

/** The same identity on an empty device, as after importing a backup and opening the old invite. */
async function restored(device: Device, secret: string) {
  const next = { ...makeDevice(device.name), self: device.self }
  await next.store.putRoom({ ...await newRoomRecord(secret), recovering: 'syncing' })
  return next
}

it('a restored identity continues its numbering, so nothing it sends is rejected', async () => {
  const hub = new MemoryHub({ shuffle: true }), secret = newRoomSecret()
  const old = makeDevice('Alice'), bob = makeDevice('Bob')
  const a = await bringOnline(old, hub, secret), b = await bringOnline(bob, hub, secret)
  await a.sendChat('one')
  // The last thing sent has expired: Bob holds only its number.
  const last = await a.publish('snap', { mime: 'image/jpeg', mode: 'day', caption: '', parts: ['A'.repeat(22)] },
    { exp: Date.now() + 400 })
  await until(async () => (await b.events()).some(e => e.id === last.id && e.gone))
  await goOffline(old)
  const seq = a.getRoom().seq

  const phone = await restored(old, secret)
  const c = await bringOnline(phone, hub, secret)
  await until(() => !c.recovering)
  expect(c.getRoom().seq).toBeGreaterThanOrEqual(seq)
  await c.sendChat('from the new phone')
  await until(async () => (await chatTexts(bob, b.roomId)).includes('from the new phone'))
  // The shuffled hub may deliver the history after the frame that ends it.
  await until(async () => (await chatTexts(phone, b.roomId)).length === 2)
  expect(await chatTexts(phone, b.roomId)).toEqual(['one', 'from the new phone'])
  expect(b.stats.rejected.equivocation).toBeUndefined()
  // Bob must know the new phone's inbox key, or private snaps to it can't be opened.
  const key = c.getRoom().inboxKeys!.at(-1)!.pub
  await until(async () => (await b.events()).some(e => e.inner?.type === 'inbox' && (e.inner.body as { key: string }).key === key))
  await until(() => c.status().pendingCount === 0)
  await goOffline(phone); await goOffline(bob)
})

it('a restored identity sends nothing until another member is reachable, across restarts', async () => {
  const hub = new MemoryHub(), secret = newRoomSecret()
  const phone = await restored(makeDevice('Alice'), secret)
  let e = await bringOnline(phone, hub, secret)
  await expect(e.sendChat('too early')).rejects.toThrow('another member')
  await sleep(150)
  await goOffline(phone)
  e = await bringOnline(phone, hub, secret)
  expect(e.recovering).toBe(true)
  expect(await e.events()).toEqual([])
  // A room that is genuinely new to this identity unlocks too.
  const bob = makeDevice('Bob')
  const b = await bringOnline(bob, hub, secret)
  await b.sendChat('welcome')
  await until(() => !e.recovering)
  await e.sendChat('thanks')
  await until(async () => (await chatTexts(bob, b.roomId)).includes('thanks'))
  await goOffline(phone); await goOffline(bob)
})

it('a restored identity recovers a long history before sending, and ignores an absurd claimed number', async () => {
  const hub = new MemoryHub(), secret = newRoomSecret()
  const old = makeDevice('Alice'), bob = makeDevice('Bob')
  const a = await bringOnline(old, hub, secret), b = await bringOnline(bob, hub, secret)
  for (let i = 0; i < 150; i++) await a.sendChat('m' + i)
  await until(async () => (await chatTexts(bob, b.roomId)).length === 150)
  await goOffline(old)
  const phone = await restored(old, secret)
  const c = await bringOnline(phone, hub, secret)
  await c.onFrame({ t: 'sum', s: { [old.self.identity.publicKey]: { c: Number.MAX_SAFE_INTEGER } } }, 'liar')
  expect(c.getRoom().seq).toBeLessThan(LIMITS.seqJump)
  await until(() => !c.recovering)
  await c.sendChat('last')
  expect((await chatTexts(phone, b.roomId)).at(-1)).toBe('last')
  await until(async () => (await chatTexts(bob, b.roomId)).at(-1) === 'last')
  await goOffline(phone); await goOffline(bob)
}, 15000)

it('an inactive member stops blocking Read and compatibility until they return', async () => {
  const hub = new MemoryHub(), secret = newRoomSecret()
  const alice = makeDevice('Alice'), bob = makeDevice('Bob'), gone = makeDevice('Gone')
  const pub = gone.self.identity.publicKey
  const a = await bringOnline(alice, hub, secret), b = await bringOnline(bob, hub, secret)
  await bringOnline(gone, hub, secret)
  await until(async () => (await view(a)).members.length === 3)
  await goOffline(gone)
  await a.sendChat('hi')
  await until(async () => (await chatTexts(bob, b.roomId)).length === 1)
  await b.markRead()
  await until(async () => (await view(a)).messages[0]!.readBy.length === 1)
  expect((await view(a)).messages[0]!.state).toBe('sent')

  await a.setInactive(pub, true)
  let v = await view(a)
  expect(v.messages[0]!.state).toBe('read')
  expect(v.members.find(m => m.pub === pub)?.inactive).toBe(true)
  expect(deviceCompatibility(v, { ...a.status(), deviceSupport: new Set([bob.self.identity.publicKey]) }).compatible).toBe(true)
  expect((await view(b)).members.some(m => m.inactive)).toBe(false) // local choice, never shared

  const g = await bringOnline(gone, hub, secret)
  await g.sendChat('back')
  await until(async () => (await chatTexts(alice, a.roomId)).includes('back'))
  await goOffline(gone)
  v = await view(a)
  expect(v.members.find(m => m.pub === pub)?.inactive).toBe(false)
  await goOffline(alice); await goOffline(bob)
})
