import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { newReceiver, type Receiver } from '../crypto/transfer'
import type { ChatTransfer, RoomClock, RoomRecord, SelfRecord, Store, StoredEvent } from './types'

interface SottoDB extends DBSchema {
  transfer: { key: string; value: Receiver | string }
  clocks: { key: [string, string]; value: RoomClock }
  self: { key: string; value: SelfRecord }
  rooms: { key: string; value: RoomRecord }
  events: {
    key: string
    value: StoredEvent
    indexes: { room: string; senderSeq: [string, string, number] }
  }
}

const DB_VERSION = 3

export class IdbStore implements Store {
  private constructor(private db: IDBPDatabase<SottoDB>) {}

  static async open(name = 'sotto'): Promise<IdbStore> {
    const db = await openDB<SottoDB>(name, DB_VERSION, {
      upgrade(db, oldVersion) {
        db.createObjectStore('transfer')
        if (oldVersion >= 2) return
        db.createObjectStore('clocks')
        if (oldVersion >= 1) return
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

  async receiver() {
    const current = await this.db.get('transfer', 'receiver')
    if (current && typeof current !== 'string') return current
    const receiver = await newReceiver()
    await this.db.add('transfer', receiver, 'receiver')
    return receiver
  }

  async pausedFor() {
    const value = await this.db.get('transfer', 'paused')
    return typeof value === 'string' ? value : undefined
  }

  async pauseFor(code: string) {
    await this.db.add('transfer', code, 'paused')
  }

  async cancelMove() {
    await this.db.delete('transfer', 'paused')
  }

  async exportChats(): Promise<ChatTransfer> {
    const tx = this.db.transaction(['self', 'rooms', 'events', 'clocks', 'transfer'])
    if (!await tx.objectStore('transfer').get('paused')) throw Error('Pause this browser first.')
    const saved = await tx.objectStore('self').get('self')
    if (!saved) throw Error('Missing profile.')
    // Notification addresses belong to this browser, not to the chats.
    const { push: _push, claim: _claim, moved: _moved, handedOver: _handed, claimSeen: _seen, ...self } = saved
    const rooms = (await tx.objectStore('rooms').getAll()).map(({ pushSent: _sent, claimSent: _claimed, ...room }) => room)
    const events = await tx.objectStore('events').getAll()
    const clocks: ChatTransfer['clocks'] = []
    let cursor = await tx.objectStore('clocks').openCursor()
    while (cursor) {
      const [room, pub] = cursor.key
      if (pub === self.identity.publicKey) clocks.push({ room, ...cursor.value })
      cursor = await cursor.continue()
    }
    await tx.done
    return { self, rooms, events, clocks }
  }

  // Consume the receiving key in the same transaction that installs the
  // identity and history. Disk-full errors leave the destination retryable.
  async installChats(code: string, data: ChatTransfer) {
    const tx = this.db.transaction(['self', 'rooms', 'events', 'clocks', 'transfer'], 'readwrite')
    try {
      const pairing = tx.objectStore('transfer')
      const receiver = await pairing.get('receiver')
      if (!receiver || typeof receiver === 'string' || receiver.code !== code || await pairing.get('paused') ||
          await tx.objectStore('rooms').count() || await tx.objectStore('events').count())
        throw Error('Only the empty app that created this pairing code can receive chats.')
      const clocks = tx.objectStore('clocks')
      const pub = data.self.identity.publicKey
      for (const { room, seq, lamport } of data.clocks) {
        const old = await clocks.get([room, pub])
        if (old && (old.seq > seq || old.lamport > lamport)) throw Error('This device already has newer history.')
        await clocks.put({ seq, lamport }, [room, pub])
      }
      await tx.objectStore('self').put(data.self, 'self')
      for (const room of data.rooms) await tx.objectStore('rooms').add(room)
      for (const event of data.events) await tx.objectStore('events').add(event)
      await pairing.delete('receiver')
      await tx.done
    } catch (err) {
      try { tx.abort() } catch { /* already aborted */ }
      await tx.done.catch(() => undefined)
      throw err
    }
  }

  async loadSelf() {
    return this.db.get('self', 'self')
  }
  /** All or nothing, or an interrupted first launch would pair the chats with a new identity. */
  async installHandover(self: SelfRecord, rooms: RoomRecord[]) {
    const tx = this.db.transaction(['self', 'rooms'], 'readwrite')
    void tx.objectStore('self').put(self, 'self')
    for (const room of rooms) void tx.objectStore('rooms').put(room)
    await tx.done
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
  async clock(room: string, pub: string) {
    return this.db.get('clocks', [room, pub])
  }
  async commit(room: RoomRecord, pub: string, event?: StoredEvent) {
    const tx = this.db.transaction(['rooms', 'events', 'clocks'], 'readwrite')
    try {
      await tx.objectStore('rooms').put(room)
      await tx.objectStore('clocks').put({ seq: room.seq, lamport: room.lamport }, [room.id, pub])
      if (event) await tx.objectStore('events').put(event)
      await tx.done
    } catch (err) {
      // A synchronous structured-clone error need not abort an IDB transaction.
      try { tx.abort() } catch { /* already aborted */ }
      await tx.done.catch(() => undefined)
      throw err
    }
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
