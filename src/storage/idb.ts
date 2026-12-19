import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { RoomRecord, SelfRecord, Store, StoredEvent } from './types'

interface SottoDB extends DBSchema {
  self: { key: string; value: SelfRecord }
  rooms: { key: string; value: RoomRecord }
  events: {
    key: string
    value: StoredEvent
    indexes: { room: string; senderSeq: [string, string, number] }
  }
}

const DB_VERSION = 1

export class IdbStore implements Store {
  private constructor(private db: IDBPDatabase<SottoDB>) {}

  static async open(name = 'sotto'): Promise<IdbStore> {
    const db = await openDB<SottoDB>(name, DB_VERSION, {
      upgrade(db) {
        db.createObjectStore('self')
        db.createObjectStore('rooms', { keyPath: 'id' })
        const events = db.createObjectStore('events', { keyPath: 'id' })
        events.createIndex('room', 'room')
        events.createIndex('senderSeq', ['room', 'from', 'seq'])
      },
    })
    return new IdbStore(db)
  }

  close() {
    this.db.close()
  }

  async loadSelf() {
    return this.db.get('self', 'self')
  }
  async saveSelf(self: SelfRecord) {
    await this.db.put('self', self, 'self')
  }
  async listRooms() {
    return this.db.getAll('rooms')
  }
  async getRoom(id: string) {
    return this.db.get('rooms', id)
  }
  async putRoom(room: RoomRecord) {
    await this.db.put('rooms', room)
  }
  async deleteRoom(id: string) {
    const tx = this.db.transaction(['rooms', 'events'], 'readwrite')
    await tx.objectStore('rooms').delete(id)
    let cursor = await tx.objectStore('events').index('room').openCursor(id)
    while (cursor) {
      await cursor.delete()
      cursor = await cursor.continue()
    }
    await tx.done
  }
  async getEvent(id: string) {
    return this.db.get('events', id)
  }
  async putEvent(event: StoredEvent) {
    await this.db.put('events', event)
  }
  async roomEvents(roomId: string) {
    return this.db.getAllFromIndex('events', 'room', roomId)
  }
  async findBySenderSeq(roomId: string, from: string, seq: number) {
    return this.db.getFromIndex('events', 'senderSeq', [roomId, from, seq])
  }
  async markAcked(ids: string[]) {
    const tx = this.db.transaction('events', 'readwrite')
    const changed: string[] = []
    for (const id of ids) {
      const e = await tx.store.get(id)
      if (e && !e.acked) {
        e.acked = true
        await tx.store.put(e)
        changed.push(id)
      }
    }
    await tx.done
    return changed
  }
}
