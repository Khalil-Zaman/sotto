import type { RoomClock, RoomRecord, SelfRecord, Store, StoredEvent } from './types'

const clone = <T>(v: T): T => structuredClone(v)

/** In-memory Store. Used by tests and as a fallback when IndexedDB is unavailable. */
export class MemoryStore implements Store {
  private self: SelfRecord | undefined
  private rooms = new Map<string, RoomRecord>()
  private events = new Map<string, StoredEvent>()

  async loadSelf() {
    return this.self && clone(this.self)
  }
  async saveSelf(self: SelfRecord) {
    this.self = clone(self)
  }
  async listRooms() {
    return [...this.rooms.values()].map(clone)
  }
  async getRoom(id: string) {
    const r = this.rooms.get(id)
    return r && clone(r)
  }
  private clocks = new Map<string, RoomClock>()
  async clock(room: string, pub: string) {
    return clone(this.clocks.get(room + '/' + pub))
  }
  async commit(room: RoomRecord, pub: string, event?: StoredEvent) {
    const copy = clone({ room, event })
    this.rooms.set(room.id, copy.room)
    this.clocks.set(room.id + '/' + pub, { seq: room.seq, lamport: room.lamport })
    if (copy.event) this.events.set(copy.event.id, copy.event)
  }
  async putRoom(room: RoomRecord) {
    this.rooms.set(room.id, clone(room))
  }
  async deleteRoom(id: string) {
    this.rooms.delete(id)
    for (const [eid, e] of this.events) if (e.room === id) this.events.delete(eid)
  }
  async getEvent(id: string) {
    const e = this.events.get(id)
    return e && clone(e)
  }
  async putEvent(event: StoredEvent) {
    this.events.set(event.id, clone(event))
  }
  async roomEvents(roomId: string) {
    return [...this.events.values()].filter((e) => e.room === roomId).map(clone)
  }
  async findBySenderSeq(roomId: string, from: string, seq: number) {
    for (const e of this.events.values()) if (e.room === roomId && e.from === from && e.seq === seq) return clone(e)
    return undefined
  }
  async markAcked(ids: string[]) {
    const changed: string[] = []
    for (const id of ids) {
      const e = this.events.get(id)
      if (e && !e.acked) {
        e.acked = true
        changed.push(id)
      }
    }
    return changed
  }
}
