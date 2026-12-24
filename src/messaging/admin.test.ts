import { afterEach, describe, expect, it } from 'vitest'
import { openBox, sealBox } from '../crypto/box'
import { generateIdentity } from '../crypto/identity'
import { newRoomSecret, roomIdFromSecret } from '../crypto/room'
import { MemoryHub } from '../network/memory'
import type { RoomRecord } from '../storage/types'
import { bringOnline, chatTexts, goOffline, makeDevice, newRoomRecord, sleep, until, type Device } from '../test/helpers'
import { buildRoomView } from './view'

const devices: Device[] = []
afterEach(async () => { for (const d of devices.splice(0)) await goOffline(d) })

const fast = { settleMs: 30, lateMs: 300 }
const pub = (d: Device) => d.self.identity.publicKey

/** People in one chat made by the first of them, all connected. */
async function chat(names: string[], hub = new MemoryHub()) {
  const secret = newRoomSecret()
  const id = await roomIdFromSecret(secret)
  const people = names.map(n => makeDevice(n))
  devices.push(...people)
  for (const p of people) {
    await p.store.putRoom({ ...await newRoomRecord(secret), creator: pub(people[0]!) })
    await bringOnline(p, hub, secret, fast)
  }
  const see = async (d: Device) => buildRoomView((await d.store.getRoom(id))!, await d.store.roomEvents(id), pub(d))
  await until(async () => (await Promise.all(people.map(see))).every(v => v.members.length === names.length), 5000, 'everyone')
  const texts = (d: Device) => chatTexts(d, id)
  /** Come back after being closed, with whatever was stored. */
  const reopen = (d: Device) => bringOnline(d, hub, secret, fast)
  /** Use an invitation made now by `by`. */
  const join = async (d: Device, by: Device) => {
    await goOffline(d)
    const from = by.engine!.getRoom()
    const old = await d.store.getRoom(id)
    const { out: _out, ...room } = old ?? await newRoomRecord(secret)
    const lamport = Math.max(room.lamport, from.lamport)
    await d.store.putRoom({ ...room, secret: from.secret, start: await roomIdFromSecret(from.secret), lamport, back: lamport,
      creator: from.creator, ...(old ? { keys: [...(old.keys ?? []), old.secret] } : {}) } as RoomRecord)
    await reopen(d)
  }
  return { secret, id, hub, people, see, texts, reopen, join }
}
const same = (people: Device[]) => until(() => new Set(people.map(p => p.engine!.getRoom().secret)).size === 1 &&
  people.every(p => p.engine!.status().online.length === people.length - 1), 5000, 'same key')

describe('removing people', () => {
  it('leaves them out of everything new, while the rest carry on with the same history', async () => {
    const { id, people: [a, b, c], see, texts, secret } = await chat(['Ann', 'Bob', 'Cat'])
    await a!.engine!.sendChat('before')
    await until(async () => (await texts(c!)).includes('before'))
    await a!.engine!.removeMember(pub(c!))
    await until(() => c!.engine!.out)
    await same([a!, b!])
    expect(a!.engine!.getRoom().secret).not.toBe(secret)
    await b!.engine!.sendChat('after')
    await until(async () => (await texts(a!)).includes('after'))
    expect(await texts(a!)).toEqual(['before', 'after'])
    expect(await texts(c!)).toEqual(['before'])
    await expect(c!.engine!.sendChat('hello?')).rejects.toThrow('no longer')
    const view = await see(b!)
    expect(view.members.map(m => m.name)).toEqual(['Bob', 'Ann'])
    expect(view.former.map(m => m.name)).toEqual(['Cat'])
    expect(view.adminNotes.map(n => n.kind)).toEqual(['removed'])
    expect((await see(c!)).out).toBe(true)
    // Nothing they hold opens it.
    const sealed = (await b!.store.roomEvents(id)).find(e => (e.inner?.body as { text?: string }).text === 'after')!.sealed!
    expect((await c!.engine!.open(sealed)).ok).toBe(false)
    expect((await a!.engine!.open(sealed)).ok).toBe(true)
  })

  it('only works for admins, and never on whoever made the chat', async () => {
    const { people: [a, b, c], see } = await chat(['Ann', 'Bob', 'Cat'])
    await expect(b!.engine!.removeMember(pub(c!))).rejects.toThrow('Only admins')
    // A modified app can still send it. Nobody follows.
    const boxes = { [pub(a!)]: await sealBox(b!.engine!.roomId, 'key', pub(a!), newRoomSecret()), [pub(b!)]: await sealBox(b!.engine!.roomId, 'key', pub(b!), newRoomSecret()) }
    await b!.engine!.publish('admin', { op: 'key', base: b!.engine!.roomId, next: await roomIdFromSecret(newRoomSecret()), boxes, remove: [pub(c!)] })
    await b!.engine!.publish('admin', { op: 'admin', who: pub(b!), on: true })
    await sleep(100)
    expect((await see(c!)).members).toHaveLength(3)
    expect((await see(c!)).members.filter(m => m.admin).map(m => m.name)).toEqual(['Ann'])
    expect(c!.engine!.out).toBe(false)
    expect(b!.engine!.out).toBe(false)

    await a!.engine!.setAdmin(pub(b!), true)
    await until(async () => (await see(b!)).admin)
    await expect(b!.engine!.removeMember(pub(a!))).rejects.toThrow('can’t be removed')
    await b!.engine!.setAdmin(pub(a!), false)
    await sleep(100)
    expect((await see(c!)).members.filter(m => m.admin)).toHaveLength(2)
    await b!.engine!.removeMember(pub(c!))
    await until(() => c!.engine!.out)
    await same([a!, b!])
  })

  it('ignores what they write afterwards, even sent by someone who had not heard', async () => {
    const { people: [a, b, c], see, texts, hub, secret } = await chat(['Ann', 'Bob', 'Cat'])
    await goOffline(b!)
    // Cat's phone never hears: only Bob does, later.
    await goOffline(c!)
    await a!.engine!.removeMember(pub(c!))
    await sleep(80)
    await goOffline(a!)
    const other = new MemoryHub()
    await bringOnline(b!, other, secret, fast)
    await bringOnline(c!, other, secret, fast)
    for (let i = 0; i < 12; i++) await c!.engine!.sendChat('still here ' + i)
    await until(async () => (await texts(b!)).length === 12)
    await goOffline(b!)
    await goOffline(c!)
    // Bob hears about the change from the relays: the same signed event.
    const change = (await a!.store.roomEvents(b!.engine?.roomId ?? await roomIdFromSecret(secret))).find(e => e.type === 'admin')!
    await bringOnline(b!, hub, secret, fast)
    await b!.engine!.receiveMail([change.sealed!])
    await bringOnline(a!, hub, secret, fast)
    await same([a!, b!])
    await sleep(100)
    for (const d of [a!, b!]) expect((await see(d)).messages).toEqual([])
  })

  it('stops answering old links the moment the key changes', async () => {
    const { id, hub, secret, people: [a, b, c], texts } = await chat(['Ann', 'Bob', 'Cat'])
    await a!.engine!.sendChat('before')
    await until(async () => (await texts(b!)).includes('before'))
    for (const d of [a!, b!]) { // still on the old connection for a while
      await goOffline(d)
      await bringOnline(d, hub, secret, { settleMs: 5000 })
    }
    await until(() => a!.engine!.status().online.length === 2)
    await a!.engine!.removeMember(pub(c!))
    await until(() => b!.engine!.getRoom().secret === a!.engine!.getRoom().secret)
    await goOffline(c!)
    const late = makeDevice('Late')
    devices.push(late)
    await late.store.putRoom({ ...await newRoomRecord(secret), inviterName: 'Ann' })
    await bringOnline(late, hub, secret, fast)
    await until(() => late.engine!.out)
    expect(await chatTexts(late, id)).toEqual([])
  })

  it('two admins removing different people at once both get their way', async () => {
    const { people: [a, b, c, d], see } = await chat(['Ann', 'Bob', 'Cat', 'Dan'])
    await a!.engine!.setAdmin(pub(b!), true)
    await until(async () => (await see(b!)).admin && (await see(c!)).members.filter(m => m.admin).length === 2 &&
      (await see(d!)).members.filter(m => m.admin).length === 2)
    await Promise.all([a!.engine!.removeMember(pub(c!)), b!.engine!.removeMember(pub(d!))])
    await until(() => c!.engine!.out && d!.engine!.out, 5000, 'both out')
    // One of the two keys was also given to the person the other admin removed, so it gets replaced.
    await until(() => [c!, d!].every(gone => {
      const room = gone.engine!.getRoom()
      return ![room.secret, ...(room.keys ?? [])].includes(a!.engine!.getRoom().secret)
    }), 5000, 'a key neither has')
    await same([a!, b!])
    await a!.engine!.sendChat('just us')
    await until(async () => (await see(b!)).messages.length === 1)
  })

  it('lets them back in with a new link, with what they missed', async () => {
    const { people: [a, b, c], see, texts, join } = await chat(['Ann', 'Bob', 'Cat'])
    await a!.engine!.removeMember(pub(c!))
    await until(() => c!.engine!.out)
    await same([a!, b!])
    await a!.engine!.sendChat('missed')
    await join(c!, a!)
    expect(c!.engine!.out).toBe(false)
    await same([a!, b!, c!])
    await c!.engine!.sendChat('back')
    await until(async () => (await texts(b!)).includes('back') && (await texts(c!)).includes('missed'))
    await until(async () => (await see(b!)).members.length === 3)
    expect((await see(b!)).messages.map(m => m.text)).toEqual(['missed', 'back'])
    expect((await see(c!)).messages.map(m => m.text)).toEqual(['missed', 'back'])
    // And out again.
    await b!.engine!.sendChat('hi')
    await a!.engine!.removeMember(pub(c!))
    await until(() => c!.engine!.out)
    await same([a!, b!])
  })
})

describe('locking', () => {
  it('turns off old links and lets only admins add people', async () => {
    const { id, hub, people: [a, b], see, texts, join } = await chat(['Ann', 'Bob'])
    const link = a!.engine!.getRoom().secret
    await a!.engine!.setLocked(true)
    await until(async () => (await see(b!)).locked)
    await same([a!, b!])
    await a!.engine!.sendChat('private now')
    // The old link leads nowhere.
    const late = makeDevice('Late')
    devices.push(late)
    await bringOnline(late, hub, link, fast)
    await sleep(100)
    await until(() => late.engine!.status().online.length === 0)
    expect(await texts(late)).toEqual([])
    // Someone given the current key without an admin's say can't write here.
    const dan = makeDevice('Dan')
    devices.push(dan)
    await join(dan, b!)
    await dan.engine!.sendChat('let me in')
    await until(async () => (await b!.store.roomEvents(id)).some(e => e.from === pub(dan)))
    expect((await see(b!)).messages.map(m => m.text)).toEqual(['private now'])
    expect((await see(b!)).members).toHaveLength(2)
    // Until an admin adds them.
    await a!.engine!.addMember(pub(dan), 'Dan')
    await until(async () => (await see(b!)).invited.some(p => p.name === 'Dan'))
    await join(dan, a!)
    await dan.engine!.sendChat('thanks')
    await until(async () => (await see(b!)).messages.some(m => m.text === 'thanks'))
    await until(async () => (await see(b!)).members.length === 3)
    await until(async () => (await see(dan)).members.length === 3)
    // Even Dan's own phone agrees, once it has caught up, that the early message never counted.
    await until(async () => (await see(dan)).messages.map(m => m.text).join() === 'private now,thanks', 5000, 'agreement')
    expect(await texts(dan)).toContain('private now')
    expect((await see(b!)).invited).toEqual([])
    // Unlocking keeps the same key, so a new link works again.
    await a!.engine!.setLocked(false)
    await until(async () => !(await see(b!)).locked)
  })

  it('reaches someone who was away for several changes', async () => {
    const { people: [a, b, c], see, texts, hub, secret } = await chat(['Ann', 'Bob', 'Cat'])
    await goOffline(b!)
    await a!.engine!.setLocked(true)
    await sleep(80)
    await a!.engine!.removeMember(pub(c!))
    await sleep(80)
    await a!.engine!.sendChat('hello Bob')
    const changes = (await a!.engine!.adminEvents()).map(e => e.sealed!)
    await bringOnline(b!, hub, secret, fast)
    // As from the old address, which hands over whatever opens. It takes a pass per change.
    for (let i = 0; i < 2; i++) for (const e of changes) await b!.engine!.receiveMail([e])
    await same([a!, b!])
    await until(async () => (await texts(b!)).includes('hello Bob'))
    expect((await see(b!)).members).toHaveLength(2)
  })
})

describe('someone new after the key changed', () => {
  it('still gets the history if the admin closed the app straight after', async () => {
    const { hub, secret, people: [a, b, c, d], see, texts, join } = await chat(['Ann', 'Bob', 'Cat', 'Dan'])
    await a!.engine!.sendChat('old')
    await a!.engine!.setAdmin(pub(b!), true)
    await until(async () => (await see(b!)).admin && (await texts(b!)).includes('old'))
    await goOffline(a!)
    await bringOnline(a!, hub, secret, { settleMs: 5000 })
    await until(() => a!.engine!.status().online.length === 3)
    await a!.engine!.removeMember(pub(c!))
    await until(() => [b!, d!].every(x => x.engine!.getRoom().secret === a!.engine!.getRoom().secret))
    await goOffline(a!)
    await sleep(80)
    const eve = makeDevice('Eve')
    devices.push(eve)
    await join(eve, b!)
    await until(async () => (await texts(eve)).includes('old'), 5000, 'history')
    await until(async () => (await see(eve)).members.filter(m => m.admin).map(m => m.name).sort().join() === 'Ann,Bob', 5000, 'admins')
  })

  it('reads what came before, knows who the admins are, and follows the next change', async () => {
    const { people: [a, b, c], see, join } = await chat(['Ann', 'Bob', 'Cat'])
    await a!.engine!.sendChat('one')
    await a!.engine!.setAdmin(pub(b!), true)
    await a!.engine!.removeMember(pub(c!))
    await same([a!, b!])
    await b!.engine!.sendChat('two')
    const eve = makeDevice('Eve')
    devices.push(eve)
    await join(eve, b!)
    await until(async () => (await see(eve)).messages.length === 2, 5000, 'history')
    await until(async () => (await see(eve)).members.filter(m => m.admin).map(m => m.name).sort().join() === 'Ann,Bob', 5000, 'admins')
    await until(async () => (await see(b!)).members.length === 3)
    await b!.engine!.setLocked(true)
    await same([a!, b!, eve])
    expect(eve.engine!.out).toBe(false)
  })
})

/** What the old address does: everyone gets the admin changes the others know, until they agree. */
async function passOn(people: Device[], agree: () => Promise<boolean> | boolean = () => true) {
  const same = () => new Set(people.map(p => p.engine!.getRoom().secret)).size === 1
  for (const end = Date.now() + 10_000; !(same() && await agree());) {
    if (Date.now() > end) throw Error('no agreement')
    const all = (await Promise.all(people.map(p => p.engine!.adminEvents()))).flat().map(e => e.sealed!)
    for (const p of people) for (const e of all) await p.engine!.receiveMail([e])
    await sleep(100)
  }
}

describe('changes that cross', () => {
  /** Ann removes Cat and lets Eve in while Bob, also an admin, is away. */
  async function apart(names: string[]) {
    const c = await chat(names)
    const [a, b, cat] = c.people as [Device, Device, Device]
    await a.engine!.setAdmin(pub(b), true)
    await until(async () => (await c.see(b)).admin)
    await goOffline(b)
    await a.engine!.removeMember(pub(cat))
    await until(() => cat.engine!.out)
    await sleep(80)
    const eve = makeDevice('Eve')
    devices.push(eve)
    await c.join(eve, a)
    await until(async () => (await c.see(a)).members.some(m => m.name === 'Eve'))
    await a.engine!.sendChat('hi Eve')
    await until(async () => (await c.texts(eve)).includes('hi Eve'))
    // Bob's phone has no connection, and he doesn't know.
    await bringOnline(b, new MemoryHub(), c.secret, fast)
    return { ...c, a, b, cat, eve }
  }

  it('an admin who had not heard ends up with everything said since, and nobody new is left out', async () => {
    const { a, b, eve, people, see, texts, reopen } = await apart(['Ann', 'Bob', 'Cat', 'Dan'])
    const dan = people[3]!
    await b.engine!.sendChat('from Bob')
    await b.engine!.removeMember(pub(dan))
    await b.engine!.sendChat('bye Dan')
    await sleep(80)
    await goOffline(b)
    await reopen(b)
    const lack = (d: Device) => ![d.engine!.getRoom().secret, ...(d.engine!.getRoom().keys ?? [])].includes(a.engine!.getRoom().secret)
    await passOn([a, b, eve], () => lack(people[2]!) && lack(dan) && a.engine!.isBarred(pub(dan)))
    await same([a, b, eve])
    for (const d of [a, b, eve]) {
      await until(async () => (await texts(d)).length === 3, 5000, 'all messages')
      expect((await see(d)).members.map(m => m.name).sort()).toEqual(['Ann', 'Bob', 'Eve'])
    }
  })

  it('hearing the change that lost first puts nobody out', async () => {
    const { people, see, id } = await chat(['Ann', 'Bob', 'Cat', 'Dan', 'Eve'])
    const [a, b, c, d, eve] = people as [Device, Device, Device, Device, Device]
    await a.engine!.setAdmin(pub(b), true)
    await until(async () => (await see(b)).admin && (await see(eve)).members.filter(m => m.admin).length === 2)
    await goOffline(b)
    await goOffline(eve)
    await a.engine!.removeMember(pub(c))
    // Bob hasn't met Eve.
    for (const e of await b.store.roomEvents(id)) if (e.from === pub(eve)) await b.store.putEvent({ ...e, type: 'chat', gone: true })
    await bringOnline(b, new MemoryHub(), a.engine!.getRoom().keys![0]!, fast)
    await b.engine!.removeMember(pub(d))
    const [first, second] = [b, a].map(x => x.engine!.adminEvents())
    await bringOnline(eve, new MemoryHub(), a.engine!.getRoom().keys![0]!, fast)
    for (const e of await first!) await eve.engine!.receiveMail([e.sealed!])
    expect(eve.engine!.isBarred(pub(eve))).toBe(true)
    await sleep(60)
    for (const e of await second!) await eve.engine!.receiveMail([e.sealed!])
    expect(eve.engine!.getRoom().secret).toBe(a.engine!.getRoom().secret)
    await sleep(600)
    expect(eve.engine!.out).toBe(false)
  })

  it('a lock that lost is done again', async () => {
    const { a, b, eve, see, reopen } = await apart(['Ann', 'Bob', 'Cat'])
    await b.engine!.setLocked(true)
    await sleep(80)
    await goOffline(b)
    await reopen(b)
    await passOn([a, b, eve], async () => (await see(a)).locked && (await see(eve)).locked)
    await same([a, b, eve])
    expect((await see(a)).members).toHaveLength(3)
  })

  it('another admin finishes the change of one who no longer can', async () => {
    const { people, see, reopen } = await chat(['Ann', 'Bob', 'Cat', 'Dan'])
    const [a, b, c, d] = people as [Device, Device, Device, Device]
    await a.engine!.setAdmin(pub(b), true)
    await until(async () => (await see(b)).admin)
    await goOffline(b)
    await a.engine!.removeMember(pub(d)) // its key goes to Cat
    await bringOnline(b, new MemoryHub(), a.engine!.getRoom().keys![0]!, fast)
    await b.engine!.removeMember(pub(c))
    await a.engine!.setAdmin(pub(b), false)
    await sleep(80)
    await goOffline(b)
    await reopen(b)
    await passOn([a, b], () => a.engine!.isBarred(pub(c)))
    await until(() => (c.engine!.getRoom().keys ?? []).concat(c.engine!.getRoom().secret).every(k => k !== a.engine!.getRoom().secret), 5000, 'a key Cat lacks')
    await same([a, b])
  })
})

describe('an app that breaks the rules', () => {
  it('gets nowhere with a new name and an old link', async () => {
    const { id, people: [a, b, c], see, secret } = await chat(['Ann', 'Bob', 'Cat'])
    await a!.engine!.removeMember(pub(c!))
    await same([a!, b!])
    // Cat again, as someone new, leaving a message at the old address.
    const other = makeDevice('Mum')
    devices.push(other)
    await bringOnline(other, new MemoryHub(), secret, fast)
    await other.engine!.sendChat('it is me')
    const posts = (await other.store.roomEvents(id)).map(e => e.sealed!)
    for (const d of [a!, b!]) for (const e of posts) await d.engine!.receiveMail([e])
    for (const d of [a!, b!]) {
      expect((await see(d)).members.map(m => m.name)).not.toContain('Mum')
      expect((await see(d)).messages).toEqual([])
      expect(d.engine!.isMember(pub(other))).toBe(false)
      expect(await d.engine!.keyFor(pub(other))).toBeUndefined()
    }
    await a!.engine!.setLocked(true)
    const change = (await a!.engine!.adminEvents()).find(e => (e.inner!.body as { lock?: true }).lock)!
    expect(Object.keys((change.inner!.body as { boxes: object }).boxes).sort()).toEqual([pub(a!), pub(b!)].sort())
  })

  it('cannot leave out whoever made the chat, or hide changes from people who were away', async () => {
    const { people: [a, b, c], see } = await chat(['Ann', 'Bob', 'Cat'])
    await a!.engine!.setAdmin(pub(b!), true)
    await until(async () => (await see(b!)).admin && (await see(c!)).members.filter(m => m.admin).length === 2)
    const secret = newRoomSecret()
    const boxes: Record<string, string> = {}
    for (const who of [b!, c!]) boxes[pub(who)] = await sealBox(b!.engine!.roomId, 'key', pub(who), secret)
    await b!.engine!.publish('admin', { op: 'key', base: b!.engine!.roomId, next: await roomIdFromSecret(secret), boxes, lock: true })
    for (let i = 0; i < 40; i++) await c!.engine!.publish('admin', { op: 'prev', secret: newRoomSecret() })
    await sleep(150)
    expect(a!.engine!.out).toBe(false)
    expect(c!.engine!.getRoom().secret).toBe(a!.engine!.getRoom().secret)
    expect((await a!.engine!.adminEvents()).map(e => (e.inner!.body as { op: string }).op)).toEqual(['admin'])
  })
})

it('a chat of 90 people still fits in one change, and someone whose introduction was pruned is kept', async () => {
  const { id, people: [a, b, c] } = await chat(['Ann', 'Bob', 'Cat'])
  const e = (await a!.store.roomEvents(id)).find(x => x.type === 'profile' && x.from === pub(b!))!
  const { inner: _inner, sealed: _sealed, ...tomb } = e
  await a!.store.putEvent({ ...tomb, gone: true })
  for (let i = 0; i < 88; i++) await a!.engine!.addMember(generateIdentity().publicKey, 'P' + i)
  await a!.engine!.removeMember(pub(c!))
  await same([a!, b!])
  expect(b!.engine!.out).toBe(false)
}, 20_000)

describe('chats from before there were admins', () => {
  it('belong to whoever wrote first, settled once', async () => {
    const hub = new MemoryHub()
    const secret = newRoomSecret()
    const [a, b] = [makeDevice('Ann'), makeDevice('Bob')]
    devices.push(a, b)
    await bringOnline(a, hub, secret)
    await sleep(5)
    await bringOnline(b, hub, secret)
    const id = a.engine!.roomId
    for (const [d, other] of [[a, b], [b, a]] as const)
      await until(async () => (await d.store.roomEvents(id)).some(e => e.from === pub(other) && e.type === 'profile'))
    for (const d of [a, b]) {
      await goOffline(d)
      await bringOnline(d, hub, secret, fast)
      expect(d.engine!.getRoom().creator).toBe(pub(a))
    }
    await a.engine!.setLocked(true)
    await same([a, b])
  })
})

it('a box opens only for its recipient, room and purpose', async () => {
  const [me, other] = [generateIdentity(), generateIdentity()]
  const [room, elsewhere] = [await roomIdFromSecret(newRoomSecret()), await roomIdFromSecret(newRoomSecret())]
  const box = await sealBox(room, 'key', me.publicKey, 'secret')
  expect(await openBox(room, 'key', me, box)).toBe('secret')
  expect(await openBox(room, 'key', other, box)).toBeUndefined()
  expect(await openBox(room, 'invite', me, box)).toBeUndefined()
  expect(await openBox(elsewhere, 'key', me, box)).toBeUndefined()
  expect(await openBox(room, 'key', me, 'AAAA')).toBeUndefined()
})
