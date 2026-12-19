import { generateIdentity } from '../crypto/identity'
import { newRoomSecret, roomIdFromSecret } from '../crypto/room'
import { RoomEngine, type EngineDeps } from '../messaging/engine'
import type { MemoryHub } from '../network/memory'
import { MemoryStore } from '../storage/memory'
import type { RoomRecord, SelfRecord, Store } from '../storage/types'

export interface Device {
  name: string
  store: Store
  self: SelfRecord
  engine?: RoomEngine
}

export function makeDevice(name: string, store: Store = new MemoryStore()): Device {
  return {
    name,
    store,
    self: {
      identity: generateIdentity(),
      profile: { name, emoji: '🦊', color: '#3b82f6' },
      settings: { readReceipts: true },
      createdAt: Date.now(),
    },
  }
}

export async function newRoomRecord(secret = newRoomSecret()): Promise<RoomRecord> {
  return {
    id: await roomIdFromSecret(secret),
    secret,
    createdAt: Date.now(),
    lastActivity: Date.now(),
    seq: 0,
    lamport: 0,
    lastReadAt: 0,
  }
}

export async function bringOnline(
  device: Device,
  hub: MemoryHub,
  secret: string,
  extra: Partial<EngineDeps> = {}
): Promise<RoomEngine> {
  const id = await roomIdFromSecret(secret)
  const room = (await device.store.getRoom(id)) ?? (await newRoomRecord(secret))
  await device.store.putRoom(room)
  const engine = await RoomEngine.open(
    {
      store: device.store,
      getSelf: () => device.self,
      transports: hub.factory(),
      tickMs: 50,
      receiptDelayMs: 10,
      ...extra,
    },
    room
  )
  await engine.start()
  device.engine = engine
  return engine
}

export async function goOffline(device: Device) {
  await device.engine?.stop()
  device.engine = undefined
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function until(check: () => boolean | Promise<boolean>, timeoutMs = 4000, label = 'condition') {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await check()) return
    await sleep(10)
  }
  throw new Error(`timed out waiting for ${label}`)
}

export async function chatTexts(device: Device, roomId: string): Promise<string[]> {
  const events = await device.store.roomEvents(roomId)
  return events
    .filter((e) => e.type === 'chat' && !e.gone && e.inner)
    .sort((a, b) => a.lamport - b.lamport || a.ts - b.ts)
    .map((e) => (e.inner!.body as { text: string }).text)
}
