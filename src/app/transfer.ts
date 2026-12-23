import { INBOX_KEEP_MS } from '../crypto/direct'
import { identityFromSecret } from '../crypto/identity'
import { deriveRoomKeys, type RoomKeys } from '../crypto/room'
import { openEvent, type OpenResult } from '../crypto/seal'
import { decryptTransfer, encryptTransfer, type Receiver } from '../crypto/transfer'
import { isChatTransfer } from '../protocol/schema'
import type { ChatTransfer } from '../storage/types'

const lifetime = 30 * 60_000

export async function makeTransfer(data: ChatTransfer, code: string, now = Date.now()) {
  const rooms = data.rooms.map(room => ({
    ...room, inboxKeys: room.inboxKeys?.filter(k => k.created + INBOX_KEEP_MS > now),
  }))
  const events = data.events.map(({ inner: _inner, ...e }) =>
    e.exp !== undefined && e.exp <= now ? { ...e, gone: true, sealed: undefined } : e)
  return encryptTransfer(code, { ...data, v: 1, created: now, rooms, events })
}

export async function readTransfer(file: Blob, receiver: Receiver, now = Date.now()): Promise<ChatTransfer> {
  const data = await decryptTransfer(receiver, file)
  const invalid = () => Error('Could not verify this transfer. Save a new file from your browser.')
  if (!isChatTransfer(data)) throw invalid()
  if (data.created + lifetime < now || data.created > now + 60_000)
    throw Error('Transfer expired. Save a fresh file from the paused browser.')
  const identity = identityFromSecret(data.self.identity.secretKey)
  if (identity.publicKey !== data.self.identity.publicKey) throw invalid()
  const rooms = new Map(data.rooms.map(r => [r.id, r]))
  const clocks = new Map(data.clocks.map(c => [c.room, c]))
  if (rooms.size !== data.rooms.length || clocks.size !== data.clocks.length) throw invalid()
  const keys = new Map<string, RoomKeys[]>()
  for (const room of rooms.values()) {
    const derived = await Promise.all([room.secret, ...(room.keys ?? [])].map(deriveRoomKeys))
    // Someone who joined after the key changed may never have seen the one that names the chat.
    if (!derived.some(k => k.roomId === (room.start ?? room.id))) throw invalid()
    keys.set(room.id, derived)
    const clock = clocks.get(room.id)
    if (!clock || clock.seq !== room.seq || clock.lamport !== room.lamport) throw invalid()
  }
  const slots = new Set<string>()
  for (const e of data.events) {
    const room = rooms.get(e.room)
    const slot = e.room + '/' + e.from + '/' + e.seq
    if (!room || slots.has(slot) || e.lamport > room.lamport ||
        (e.from === identity.publicKey && e.seq > room.seq)) throw invalid()
    slots.add(slot)
    if (e.gone) continue
    if (!e.sealed || e.id !== e.sealed.id) throw invalid()
    let result: OpenResult | undefined
    for (const { roomId, encKey } of keys.get(e.room)!) {
      result = await openEvent(e.sealed, encKey, e.room)
      if (result.ok) {
        e.k = roomId === e.room ? undefined : roomId
        break
      }
    }
    if (!result?.ok) throw invalid()
    const m = result.inner
    if (e.from !== m.from || e.seq !== m.seq || e.lamport !== m.lamport || e.type !== m.type ||
        e.ts !== m.ts || e.exp !== m.exp) throw invalid()
    e.inner = m
  }
  return data
}
