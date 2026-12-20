import { afterEach, describe, expect, it } from 'vitest'
import { newRoomSecret, roomIdFromSecret, deriveRoomKeys } from '../crypto/room'
import { generateIdentity } from '../crypto/identity'
import { sealEvent } from '../crypto/seal'
import { MemoryHub } from '../network/memory'
import { MemoryStore } from '../storage/memory'
import { buildRoomView } from './view'
import { bringOnline, chatTexts, goOffline, makeDevice, sleep, until, type Device } from '../test/helpers'

const devices: Device[] = []
const device = (name: string) => {
  const d = makeDevice(name)
  devices.push(d)
  return d
}
afterEach(async () => {
  for (const d of devices.splice(0)) await goOffline(d)
})

async function viewOf(d: Device, roomId: string) {
  const room = (await d.store.getRoom(roomId))!
  return buildRoomView(room, await d.store.roomEvents(roomId), d.self.identity.publicKey)
}

describe('two peers', () => {
  it('exchange messages, profiles and acks', async () => {
    const hub = new MemoryHub()
    const secret = newRoomSecret()
    const roomId = await roomIdFromSecret(secret)
    const alice = device('Alice')
    const bob = device('Bob')
    await bringOnline(alice, hub, secret)
    await bringOnline(bob, hub, secret)
    await until(() => alice.engine!.status().online.length === 1, 4000, 'presence')

    const sent = await alice.engine!.sendChat('hello bob')
    await until(async () => (await chatTexts(bob, roomId)).includes('hello bob'), 4000, 'bob receives')
    await until(async () => (await alice.store.getEvent(sent.id))?.acked === true, 4000, 'ack')

    const bobView = await viewOf(bob, roomId)
    expect(bobView.members.map((m) => m.name).sort()).toEqual(['Alice', 'Bob'])
    expect(bobView.title).toBe('Alice')
  })

  it('moves own messages pending -> sent -> delivered -> read on evidence only', async () => {
    const hub = new MemoryHub()
    const secret = newRoomSecret()
    const roomId = await roomIdFromSecret(secret)
    const alice = device('Alice')
    const bob = device('Bob')
    await bringOnline(bob, hub, secret)
    await bringOnline(alice, hub, secret)
    await until(async () => (await viewOf(alice, roomId)).members.length === 2, 4000, 'profiles')
    await goOffline(bob)

    const sent = await alice.engine!.sendChat('are you there?')
    const stateOf = async () => (await viewOf(alice, roomId)).messages.find((m) => m.id === sent.id)!.state
    expect(await stateOf()).toBe('pending')
    await sleep(100)
    expect(await stateOf()).toBe('pending') // nobody online: never claims more

    await bringOnline(bob, hub, secret)
    await until(async () => (await stateOf()) === 'delivered', 4000, 'delivered')
    await bob.engine!.markRead()
    await until(async () => (await stateOf()) === 'read', 4000, 'read')
  })

  it('does not send read receipts when disabled', async () => {
    const hub = new MemoryHub()
    const secret = newRoomSecret()
    const roomId = await roomIdFromSecret(secret)
    const alice = device('Alice')
    const bob = device('Bob')
    bob.self.settings.readReceipts = false
    await bringOnline(alice, hub, secret)
    await bringOnline(bob, hub, secret)
    await until(async () => (await viewOf(alice, roomId)).members.length === 2, 4000, 'profiles')
    const sent = await alice.engine!.sendChat('secret read')
    const stateOf = async () => (await viewOf(alice, roomId)).messages.find((m) => m.id === sent.id)!.state
    await until(async () => (await stateOf()) === 'delivered', 4000, 'delivered')
    await bob.engine!.markRead()
    await sleep(150)
    expect(await stateOf()).toBe('delivered')
  })
})

describe('store-and-forward gossip', () => {
  it('A sends while B is offline, C relays, A leaves, B wakes and receives', async () => {
    const hub = new MemoryHub()
    const secret = newRoomSecret()
    const roomId = await roomIdFromSecret(secret)
    const a = device('Alice')
    const b = device('Bob')
    const c = device('Charlie')

    // everyone meets once so profiles are known
    await bringOnline(a, hub, secret)
    await bringOnline(b, hub, secret)
    await bringOnline(c, hub, secret)
    await until(async () => (await viewOf(b, roomId)).members.length === 3, 4000, 'all profiles')

    await goOffline(b)
    await a.engine!.sendChat('while you were out')
    await until(async () => (await chatTexts(c, roomId)).includes('while you were out'), 4000, 'C holds it')
    await goOffline(a)

    expect(await chatTexts(b, roomId)).not.toContain('while you were out')
    await bringOnline(b, hub, secret)
    await until(async () => (await chatTexts(b, roomId)).includes('while you were out'), 4000, 'B gets it via C')

    // B's delivery receipt reaches A later through C as well
    const bPub = b.self.identity.publicKey
    await until(
      async () => (await c.store.roomEvents(roomId)).some((e) => e.from === bPub && e.type === 'receipt'),
      4000,
      "C holds B's receipt"
    )
    await goOffline(b)
    await bringOnline(a, hub, secret)
    await until(
      async () => {
        const v = await viewOf(a, roomId)
        const m = v.messages.find((x) => x.text === 'while you were out')!
        return m.deliveredTo.includes(b.self.identity.publicKey)
      },
      4000,
      "A learns B's receipt via C"
    )
  })

  it('a peer that cannot reach the author directly still gets live messages (eager relay)', async () => {
    const hub = new MemoryHub()
    const secret = newRoomSecret()
    const roomId = await roomIdFromSecret(secret)
    const a = device('Alice')
    const b = device('Bob')
    const c = device('Charlie')
    await bringOnline(a, hub, secret) // peer1
    await bringOnline(c, hub, secret) // peer2
    hub.block('peer1', 'peer3') // Alice <-> Bob has no direct path (strict NAT)
    await bringOnline(b, hub, secret) // peer3
    await until(() => b.engine!.status().online.length === 1, 4000, 'B sees only C')

    await a.engine!.sendChat('through charlie')
    await until(async () => (await chatTexts(b, roomId)).includes('through charlie'), 4000, 'relayed')
  })

  it('suppresses duplicates and does not loop', async () => {
    const hub = new MemoryHub()
    const secret = newRoomSecret()
    const roomId = await roomIdFromSecret(secret)
    const peers = ['A', 'B', 'C', 'D', 'E'].map(device)
    for (const p of peers) await bringOnline(p, hub, secret)
    await until(() => peers.every((p) => p.engine!.status().online.length === 4), 4000, 'full mesh')
    await peers[0]!.engine!.sendChat('once')
    await until(
      async () => (await Promise.all(peers.map((p) => chatTexts(p, roomId)))).every((t) => t.includes('once')),
      4000,
      'everyone'
    )
    await sleep(300)
    for (const p of peers) {
      const texts = await chatTexts(p, roomId)
      expect(texts.filter((t) => t === 'once')).toHaveLength(1)
    }
    const evFramesBefore = hub.delivered.ev ?? 0
    await sleep(300) // several sync ticks: traffic must settle, not grow without bound
    const evFramesAfter = hub.delivered.ev ?? 0
    expect(evFramesAfter - evFramesBefore).toBeLessThan(20)
  })

  it('converges under out-of-order delivery', async () => {
    let seed = 42
    const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
    const hub = new MemoryHub({ shuffle: true, random })
    const secret = newRoomSecret()
    const roomId = await roomIdFromSecret(secret)
    const a = device('Alice')
    const b = device('Bob')
    const c = device('Charlie')
    for (const p of [a, b, c]) await bringOnline(p, hub, secret)
    await until(() => [a, b, c].every((p) => p.engine!.status().online.length === 2), 4000, 'mesh')
    for (let i = 0; i < 15; i++) {
      await a.engine!.sendChat(`a${i}`)
      await b.engine!.sendChat(`b${i}`)
    }
    const expected = 30
    await until(
      async () => (await Promise.all([a, b, c].map((p) => chatTexts(p, roomId)))).every((t) => t.length === expected),
      6000,
      'all 30 everywhere'
    )
    const orders = await Promise.all([a, b, c].map((p) => viewOf(p, roomId)))
    const seqs = orders.map((v) => v.messages.map((m) => m.id).join(','))
    expect(new Set(seqs).size).toBe(1) // deterministic ordering on every device
  })
})

describe('durability', () => {
  it('queues messages with no peers and flushes after a restart', async () => {
    const hub = new MemoryHub()
    const secret = newRoomSecret()
    const roomId = await roomIdFromSecret(secret)
    const store = new MemoryStore()
    const alice = makeDevice('Alice', store)
    devices.push(alice)
    await bringOnline(alice, hub, secret)
    await alice.engine!.sendChat('queued 1')
    await alice.engine!.sendChat('queued 2')
    expect(alice.engine!.status().pendingCount).toBeGreaterThanOrEqual(2)

    // "app restart": a brand new engine over the same store
    await goOffline(alice)
    await bringOnline(alice, hub, secret)
    const bob = device('Bob')
    await bringOnline(bob, hub, secret)
    await until(async () => (await chatTexts(bob, roomId)).length === 2, 4000, 'flushed')
    expect(await chatTexts(bob, roomId)).toEqual(['queued 1', 'queued 2'])
    await until(() => alice.engine!.status().pendingCount === 0, 4000, 'outbox empty')
  })

  it('keeps sequence numbers monotonic across restarts', async () => {
    const hub = new MemoryHub()
    const secret = newRoomSecret()
    const roomId = await roomIdFromSecret(secret)
    const alice = device('Alice')
    await bringOnline(alice, hub, secret)
    await alice.engine!.sendChat('one')
    await goOffline(alice)
    await bringOnline(alice, hub, secret)
    await alice.engine!.sendChat('two')
    const own = (await alice.store.roomEvents(roomId)).filter((e) => e.from === alice.self.identity.publicKey)
    const seqs = own.map((e) => e.seq).sort((x, y) => x - y)
    expect(new Set(seqs).size).toBe(seqs.length)
  })
})

describe('untrusted input', () => {
  it('rejects garbage, wrong-key and replayed frames without breaking', async () => {
    const hub = new MemoryHub()
    const secret = newRoomSecret()
    const roomId = await roomIdFromSecret(secret)
    const alice = device('Alice')
    const engine = await bringOnline(alice, hub, secret)

    await engine.onFrame({ t: 'ev', e: [{ junk: true }] }, 'x')
    await engine.onFrame({ t: 'ev', e: 'nope' }, 'x')
    await engine.onFrame(42, 'x')

    // a well-formed envelope sealed with a different room's key
    const otherKeys = await deriveRoomKeys(newRoomSecret())
    const mallory = generateIdentity()
    const foreign = await sealEvent(
      { v: 1, type: 'chat', room: otherKeys.roomId, from: mallory.publicKey, seq: 1, lamport: 1, ts: 1, body: { text: 'x' } },
      mallory,
      otherKeys.encKey
    )
    await engine.onFrame({ t: 'ev', e: [{ ...foreign, r: roomId }] }, 'x')
    expect(engine.stats.rejected['decrypt-failed']).toBe(1)
    expect(engine.stats.rejected['bad-envelope']).toBe(1)
    expect(engine.stats.rejected['bad-frame']).toBe(2)

    // replay of a valid event is a no-op
    const keys = await deriveRoomKeys(secret)
    const bobId = generateIdentity()
    const valid = await sealEvent(
      { v: 1, type: 'chat', room: roomId, from: bobId.publicKey, seq: 1, lamport: 1, ts: Date.now(), body: { text: 'hi' } },
      bobId,
      keys.encKey
    )
    await engine.onFrame({ t: 'ev', e: [valid] }, 'x')
    await engine.onFrame({ t: 'ev', e: [valid] }, 'y')
    expect(engine.stats.duplicates).toBe(1)
    expect((await chatTexts(alice, roomId)).filter((t) => t === 'hi')).toHaveLength(1)

    // same sender + seq with different content (equivocation) is rejected
    const conflicting = await sealEvent(
      { v: 1, type: 'chat', room: roomId, from: bobId.publicKey, seq: 1, lamport: 1, ts: Date.now(), body: { text: 'changed' } },
      bobId,
      keys.encKey
    )
    await engine.onFrame({ t: 'ev', e: [conflicting] }, 'x')
    expect(engine.stats.rejected.equivocation).toBe(1)
    expect(await chatTexts(alice, roomId)).not.toContain('changed')

    // events claiming to come from the far future are rejected
    const future = await sealEvent(
      { v: 1, type: 'chat', room: roomId, from: bobId.publicKey, seq: 2, lamport: 2, ts: Date.now() + 86_400_000, body: { text: 'later' } },
      bobId,
      keys.encKey
    )
    await engine.onFrame({ t: 'ev', e: [future] }, 'x')
    expect(engine.stats.rejected['future-timestamp']).toBe(1)
  })

  it('ignores a hello signed for a different transport id (presence spoofing)', async () => {
    const hub = new MemoryHub()
    const secret = newRoomSecret()
    const alice = device('Alice')
    const engine = await bringOnline(alice, hub, secret)
    const { signHello } = await import('../crypto/seal')
    const victim = generateIdentity()
    const ts = Date.now()
    await engine.onFrame({ t: 'hello', from: victim.publicKey, ts, sig: signHello(victim, engine.roomId, 'peerX', ts) }, 'peerY')
    expect(engine.stats.rejected['bad-hello']).toBe(1)
    expect(engine.status().online).toHaveLength(0)
  })
})

describe('expiry', () => {
  it('deletes expired messages everywhere and never lets them come back via sync', async () => {
    let now = Date.now()
    const clock = () => now
    const hub = new MemoryHub()
    const secret = newRoomSecret()
    const roomId = await roomIdFromSecret(secret)
    const a = device('Alice')
    const b = device('Bob')
    const c = device('Charlie')
    await bringOnline(a, hub, secret, { now: clock })
    await bringOnline(b, hub, secret, { now: clock })
    await until(() => a.engine!.status().online.length === 1, 4000, 'mesh')
    await a.engine!.publish('chat', { text: 'self-destruct' }, { exp: now + 60_000 })
    await until(async () => (await chatTexts(b, roomId)).includes('self-destruct'), 4000, 'delivered')

    // C was offline the whole time and keeps a stale copy from... nobody: simulate a
    // stale peer by copying the sealed event into C's store before expiry.
    const sealed = (await b.store.roomEvents(roomId)).find((e) => e.type === 'chat')!
    await c.store.putRoom((await b.store.getRoom(roomId))!)
    await c.store.putEvent({ ...sealed })

    now += 120_000 // time passes, message expires
    await a.engine!.expireAndPrune()
    await b.engine!.expireAndPrune()
    expect(await chatTexts(a, roomId)).not.toContain('self-destruct')
    expect(await chatTexts(b, roomId)).not.toContain('self-destruct')

    // C comes online with the stale copy; it expires locally and is not re-imported anywhere
    await bringOnline(c, hub, secret, { now: clock })
    await sleep(300)
    for (const d of [a, b, c]) expect(await chatTexts(d, roomId)).not.toContain('self-destruct')

    // a fresh device that never saw it doesn't get it either
    const d = device('Dana')
    await bringOnline(d, hub, secret, { now: clock })
    await sleep(300)
    expect(await chatTexts(d, roomId)).not.toContain('self-destruct')
  })
})

it('rejoining after deletion can send before meeting any old peer', async () => {
  const hub = new MemoryHub()
  const secret = newRoomSecret()
  const id = await roomIdFromSecret(secret)
  const a = device('A'), b = device('B')
  await bringOnline(a, hub, secret)
  await bringOnline(b, hub, secret)
  const old = await a.engine!.sendChat('old')
  await until(async () => (await chatTexts(b, id)).includes('old'))
  await goOffline(a)
  await goOffline(b)
  await a.store.deleteRoom(id)
  await bringOnline(a, hub, secret)
  const fresh = await a.engine!.sendChat('new')
  expect(fresh.seq).toBeGreaterThan(old.seq)
  expect(fresh.lamport).toBeGreaterThan(old.lamport)
  await bringOnline(b, hub, secret)
  await until(async () => (await chatTexts(b, id)).includes('new'))
  expect(await chatTexts(b, id)).toEqual(['old', 'new'])
})

it('repairs stale room clocks left by an interrupted legacy write', async () => {
  const hub = new MemoryHub()
  const secret = newRoomSecret()
  const a = device('A')
  await bringOnline(a, hub, secret)
  const old = await a.engine!.sendChat('old')
  await goOffline(a)
  const room = (await a.store.getRoom(old.room))!
  a.store = new MemoryStore()
  await a.store.putRoom({ ...room, seq: 1, lamport: 1 })
  await a.store.putEvent(old)
  await bringOnline(a, hub, secret)
  const profile = await a.store.findBySenderSeq(old.room, old.from, old.seq + 1)
  expect(profile?.type).toBe('profile')
  expect(profile!.lamport).toBeGreaterThan(old.lamport)
})

describe('game moves', () => {
  it('keeps a move that lost an offline race in the game history, marked as not counted', async () => {
    const hub = new MemoryHub()
    const secret = newRoomSecret()
    const roomId = await roomIdFromSecret(secret)
    const alice = device('Alice')
    await bringOnline(alice, hub, secret)
    const invite = await alice.engine!.sendChat('🎲 Noughts and Crosses · Tap to play')
    // Two moves for the same turn, as two of Alice's offline devices might produce.
    const first = await alice.engine!.sendChat('🎲 X at A1', invite.id)
    const second = await alice.engine!.sendChat('🎲 X at B2', invite.id)
    const view = await viewOf(alice, roomId)
    const log = view.gameLog.get(invite.id)!
    expect(log.map(m => [m.id, !!m.superseded])).toEqual([[first.id, false], [second.id, true]])
    expect(view.messages.map(m => m.id)).toEqual([invite.id])
  })
})
