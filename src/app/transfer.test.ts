import 'fake-indexeddb/auto'
import { openDB } from 'idb'
import { expect, it } from 'vitest'
import { encryptTransfer, newReceiver } from '../crypto/transfer'
import { IdbStore } from '../storage/idb'
import { MemoryHub } from '../network/memory'
import { bringOnline, goOffline, makeDevice, newRoomRecord } from '../test/helpers'
import { makeTransfer, readTransfer } from './transfer'

let id = 0
const store = () => IdbStore.open('move-test-' + ++id)

async function source() {
  const db = await store()
  const owner = makeDevice('Bob', db)
  await db.saveSelf(owner.self)
  const room = await newRoomRecord()
  const engine = await bringOnline(owner, new MemoryHub(), room.secret)
  await engine.sendChat('private message')
  const deleted = await newRoomRecord()
  await db.commit({ ...deleted, seq: 17, lamport: 23 }, owner.self.identity.publicKey)
  await db.deleteRoom(deleted.id)
  await goOffline(owner)
  const receiver = await newReceiver()
  await db.pauseFor(receiver.code)
  return { db, owner, data: await db.exportChats(), deleted, receiver }
}

it('preserves signing identity, unopened inbox keys, pending messages and clocks for deleted rooms', async () => {
  const { db, owner, data, deleted } = await source()
  const target = await store()
  const receiver = await target.receiver()
  expect(receiver.privateKey.extractable).toBe(false)
  const file = await makeTransfer(data, receiver.code)
  expect(await file.text()).not.toContain('private message')
  const imported = await readTransfer(file, receiver)
  expect(imported.events).toEqual(data.events)
  expect(imported.rooms).toEqual(data.rooms)
  await target.installChats(receiver.code, imported)
  expect(await target.loadSelf()).toEqual(owner.self)
  expect(await target.clock(deleted.id, owner.self.identity.publicKey)).toEqual({ seq: 17, lamport: 23 })
  expect((await target.receiver()).code).not.toBe(receiver.code)
  await expect(target.installChats(receiver.code, imported)).rejects.toThrow()
  await db.cancelMove()
  expect(await db.pausedFor()).toBeUndefined()
  await expect(db.exportChats()).rejects.toThrow()
})

it('rejects a different installation, tampering and expired transfers', async () => {
  const { data, receiver } = await source()
  const now = Date.now()
  const file = await makeTransfer(data, receiver.code, now)
  await expect(readTransfer(file, await newReceiver())).rejects.toThrow('different installation')
  const damaged = new Uint8Array(await file.arrayBuffer())
  damaged[100] = damaged[100]! ^ 1
  await expect(readTransfer(new Blob([damaged]), receiver)).rejects.toThrow('damaged')
  await expect(readTransfer(file, receiver, now + 31 * 60_000)).rejects.toThrow('expired')
})

it('verifies the room binding, event signatures and metadata before import', async () => {
  const { data, receiver } = await source()
  const original = data.events.find(e => e.type === 'chat')!
  const verify = async () => readTransfer(await makeTransfer(data, receiver.code), receiver)
  original.inner!.body = { text: 'ignore this unverified cache' }
  expect((await verify()).events.find(e => e.type === 'chat')?.inner?.body).toEqual({ text: 'private message' })
  original.ts++
  await expect(verify()).rejects.toThrow('verify')
  original.ts--
  original.sealed!.c = 'A'.repeat(original.sealed!.c.length)
  await expect(verify()).rejects.toThrow('verify')
  data.rooms[0]!.secret = (await newRoomRecord()).secret
  await expect(verify()).rejects.toThrow('verify')
  await expect(readTransfer(await encryptTransfer(receiver.code, { v: 1 }), receiver)).rejects.toThrow('verify')
})

it('rolls back a failed import and refuses to replace a populated installation', async () => {
  const { data } = await source()
  const target = await store()
  const original = makeDevice('Other').self
  await target.saveSelf(original)
  const { code } = await target.receiver()
  await expect(target.installChats(code, { ...data, events: [...data.events, data.events[0]!] })).rejects.toThrow()
  expect((await target.receiver()).code).toBe(code)
  expect(await target.loadSelf()).toEqual(original)
  expect(await target.listRooms()).toEqual([])
  const existing = await newRoomRecord()
  await target.putRoom(existing)
  await expect(target.installChats(code, data)).rejects.toThrow('empty app')
  expect(await target.listRooms()).toEqual([existing])
  expect(await target.loadSelf()).toEqual(original)
})

it('upgrades an existing version 2 profile without replacing its identity or history', async () => {
  const { data } = await source()
  const name = 'move-upgrade-test'
  const old = await openDB(name, 2, {
    upgrade(db) {
      db.createObjectStore('self')
      db.createObjectStore('clocks')
      db.createObjectStore('rooms', { keyPath: 'id' })
      const events = db.createObjectStore('events', { keyPath: 'id' })
      events.createIndex('room', 'room')
      events.createIndex('senderSeq', ['room', 'from', 'seq'])
    },
  })
  await old.put('self', data.self, 'self')
  for (const room of data.rooms) await old.put('rooms', room)
  for (const event of data.events) await old.put('events', event)
  for (const { room, seq, lamport } of data.clocks)
    await old.put('clocks', { seq, lamport }, [room, data.self.identity.publicKey])
  old.close()

  const upgraded = await IdbStore.open(name)
  expect(await upgraded.pausedFor()).toBeUndefined()
  await upgraded.pauseFor((await newReceiver()).code)
  expect(await upgraded.exportChats()).toEqual(data)
  upgraded.close()
})
