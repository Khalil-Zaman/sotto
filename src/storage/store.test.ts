import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { IdbStore } from './idb'
import { MemoryStore } from './memory'
import type { Store, StoredEvent } from './types'
import { generateIdentity } from '../crypto/identity'

let n = 0
const stores: Array<[string, () => Promise<Store>]> = [
  ['MemoryStore', async () => new MemoryStore()],
  ['IdbStore', async () => IdbStore.open(`test-${n++}`)],
]

const ev = (id: string, room: string, seq: number): StoredEvent => ({
  id, room, from: 'alice', seq, lamport: seq, ts: seq, type: 'chat', receivedAt: 0,
})

describe.each(stores)('%s', (_name, make) => {
  it('persists self, rooms and events', async () => {
    const s = await make()
    const self = { identity: generateIdentity(), profile: { name: 'A', emoji: '🦊', color: '#000000' }, settings: { readReceipts: true }, createdAt: 1 }
    await s.saveSelf(self)
    expect(await s.loadSelf()).toEqual(self)
    const room = { id: 'r1', secret: 's', createdAt: 1, lastActivity: 1, seq: 0, lamport: 0, lastReadAt: 0 }
    await s.putRoom(room)
    await s.putRoom({ ...room, id: 'r2' })
    expect((await s.listRooms()).map((r) => r.id).sort()).toEqual(['r1', 'r2'])
    await s.putEvent(ev('e1', 'r1', 1))
    await s.putEvent(ev('e2', 'r1', 2))
    await s.putEvent(ev('e3', 'r2', 1))
    expect((await s.roomEvents('r1')).map((e) => e.id).sort()).toEqual(['e1', 'e2'])
    expect((await s.findBySenderSeq('r1', 'alice', 2))?.id).toBe('e2')
    expect(await s.findBySenderSeq('r1', 'alice', 3)).toBeUndefined()
  })

  it('marks acks once and deletes a room with its events', async () => {
    const s = await make()
    await s.putRoom({ id: 'r1', secret: 's', createdAt: 1, lastActivity: 1, seq: 0, lamport: 0, lastReadAt: 0 })
    await s.putEvent(ev('e1', 'r1', 1))
    expect(await s.markAcked(['e1', 'missing'])).toEqual(['e1'])
    expect(await s.markAcked(['e1'])).toEqual([])
    expect((await s.getEvent('e1'))?.acked).toBe(true)
    await s.deleteRoom('r1')
    expect(await s.getRoom('r1')).toBeUndefined()
    expect(await s.roomEvents('r1')).toEqual([])
  })
})

describe.each(stores)('%s commits', (_name, make) => {
  it('rolls back all writes on failure and retains only scoped counters after deletion', async () => {
    const s = await make()
    const room = { id: 'r', secret: 's', createdAt: 1, lastActivity: 1, seq: 1, lamport: 3, lastReadAt: 0 }
    await s.commit(room, 'alice', ev('one', 'r', 1))
    const invalid = Object.assign(ev('two', 'r', 2), { uncloneable: () => {} })
    await expect(s.commit({ ...room, seq: 2 }, 'alice', invalid)).rejects.toThrow()
    expect(await s.getRoom('r')).toEqual(room)
    expect(await s.getEvent('two')).toBeUndefined()
    await s.deleteRoom('r')
    expect(await s.clock('r', 'alice')).toEqual({ seq: 1, lamport: 3 })
    expect(await s.clock('r', 'bob')).toBeUndefined()
    expect(await s.roomEvents('r')).toEqual([])
  })
})
