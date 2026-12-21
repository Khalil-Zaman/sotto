import { expect, it } from 'vitest'
import { certifyDevice, deviceHello, linkedDevice, localDevice, ownerKey, verifyDeviceHello } from '../crypto/devices'
import { generateIdentity, safetyCode } from '../crypto/identity'
import { newRoomSecret, roomIdFromSecret } from '../crypto/room'
import { MemoryHub } from '../network/memory'
import type { TransportFactory } from '../network/transport'
import { parseFrame, versionFor } from '../protocol/schema'
import { bringOnline, chatTexts, goOffline, makeDevice, until } from '../test/helpers'
import { deviceCompatibility } from './compatibility'
import type { RoomEngine } from './engine'
import { buildRoomView } from './view'

it('keeps the existing profile as both primary signer and person with the same safety code', async () => {
  const { self } = makeDevice('Alice')
  const key = self.identity.publicKey
  expect(localDevice(self)).toEqual({ person: key, device: key, role: 'primary' })
  expect(localDevice({ ...self, personKey: key })).toEqual(localDevice(self))
  expect(await safetyCode(localDevice(self).person)).toBe(await safetyCode(key))
})

it('binds a linked signer to one person and one room without giving it management rights', async () => {
  const { self } = makeDevice('Alice')
  const room = await roomIdFromSecret(newRoomSecret())
  const other = await roomIdFromSecret(newRoomSecret())
  const laptop = makeDevice('Laptop')
  const person = self.identity.publicKey
  laptop.self.personKey = person
  const device = laptop.self.identity.publicKey
  const cert = certifyDevice(self, device, room)
  expect(linkedDevice(room, device, cert)).toEqual({ person, device, role: 'linked' })
  expect(JSON.stringify(cert)).not.toContain(self.identity.secretKey)
  expect(linkedDevice(other, device, cert)).toBeUndefined()
  expect(linkedDevice(room, person, cert)).toBeUndefined()
  expect(linkedDevice(room, device, { ...cert, person: generateIdentity().publicKey })).toBeUndefined()
  expect(linkedDevice(room, device, { ...cert, admin: true })).toBeUndefined()
  expect(() => certifyDevice(laptop.self, generateIdentity().publicKey, room)).toThrow('primary')
  expect(() => ownerKey(laptop.self)).toThrow('primary')
  await expect(bringOnline(laptop, new MemoryHub(), newRoomSecret())).rejects.toThrow('cannot join')
  expect(laptop.engine).toBeUndefined()
})

it('requires a valid capability for the actual room and session and keeps event versions stable', async () => {
  const room = await roomIdFromSecret(newRoomSecret())
  const proof = deviceHello(generateIdentity(), room, 'peer1', 123)
  expect(parseFrame(proof)).toEqual(proof)
  expect(verifyDeviceHello(room, 'peer1', proof)).toBe(true)
  expect(verifyDeviceHello(room, 'peer2', proof)).toBe(false)
  expect(verifyDeviceHello(await roomIdFromSecret(newRoomSecret()), 'peer1', proof)).toBe(false)
  expect(verifyDeviceHello(room, 'peer1', { ...proof, ts: 124 })).toBe(false)
  for (const patch of [{ v: 2 }, { ts: -1 }, { sig: 'A'.repeat(1000) }, { extra: true }])
    expect(parseFrame({ ...proof, ...patch })).toBeNull()
  expect(versionFor('chat')).toBe(1)
  expect(versionFor('snap')).toBe(2)
  expect(parseFrame({ t: 'caps', v: 3 })).toBeNull()
})

// Exercise the old wire behaviour in both directions. v1 and v2 frames
// still travel unmodified, including signed presence and sync summaries.
function legacy(hub: MemoryHub): TransportFactory {
  return { async join(opts) {
    const t = await hub.factory().join(opts)
    const send = t.send.bind(t)
    const receive = t.onFrame.bind(t)
    t.send = (raw, peers) => { if (parseFrame(raw)?.t !== 'device') send(raw, peers) }
    t.onFrame = handler => receive((raw, peer) => {
      if (parseFrame(raw)?.t !== 'device') handler(raw, peer)
    })
    return t
  } }
}

async function compatibility(engine: RoomEngine) {
  const room = buildRoomView(engine.getRoom(), await engine.events(), engine.localDevice.person,
    new Set(engine.status().online.map(p => p.pub)))
  return deviceCompatibility(room, engine.status())
}

it('keeps legacy chat usable, reports the blocker by name, then remembers an upgrade and handles downgrade', async () => {
  const hub = new MemoryHub({ shuffle: true })
  const secret = newRoomSecret()
  const alice = makeDevice('Alice'), bob = makeDevice('Bob')
  const pub = bob.self.identity.publicKey
  try {
    const a = await bringOnline(alice, hub, secret)
    const b = await bringOnline(bob, hub, secret, { transports: legacy(hub) })
    await a.sendChat('before')
    await b.sendChat('reply')
    await until(async () => (await chatTexts(bob, a.roomId)).includes('before') &&
      (await chatTexts(alice, a.roomId)).includes('reply') && (await compatibility(a)).missing.length === 1)
    expect((await compatibility(a)).missing[0]?.name).toBe('Bob')
    expect(a.status().deviceSupport.has(pub)).toBe(false)
    await goOffline(bob)
    expect((await compatibility(a)).compatible).toBe(false)
    await bringOnline(bob, hub, secret)
    await until(async () => (await compatibility(a)).compatible)
    await goOffline(bob)
    await goOffline(alice)
    const reopened = await bringOnline(alice, hub, secret)
    expect((await compatibility(reopened)).compatible).toBe(true)
    await bringOnline(bob, hub, secret, { transports: legacy(hub) })
    await until(() => reopened.status().online.length === 1 && !reopened.getRoom().deviceSupport?.length)
    await goOffline(bob)
    expect((await compatibility(reopened)).compatible).toBe(false)
  } finally {
    await Promise.all([goOffline(alice), goOffline(bob)])
  }
})

it('blocks unidentified live peers, unknown authors and forged offline evidence', async () => {
  const hub = new MemoryHub()
  const alice = makeDevice('Alice')
  const secret = newRoomSecret()
  const a = await bringOnline(alice, hub, secret)
  const forged = deviceHello(generateIdentity(), a.roomId, 'peer', Date.now())
  const room = buildRoomView(a.getRoom(), await a.events(), a.localDevice.person)
  expect(deviceCompatibility(room, { ...a.status(), unidentifiedPeers: 1 }).compatible).toBe(false)
  room.knownSigners.add(forged.from)
  expect(deviceCompatibility(room, a.status()).compatible).toBe(false)
  await goOffline(alice)
  await alice.store.putRoom({ ...a.getRoom(), deviceSupport: [{ peer: 'wrong', hello: forged }] })
  const reopened = await bringOnline(alice, hub, secret)
  expect(reopened.status().deviceSupport.size).toBe(0)
  await goOffline(alice)
})
