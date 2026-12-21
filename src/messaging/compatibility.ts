import type { EngineStatus } from './engine'
import type { RoomView } from './view'

/** Compatibility is necessary but never sufficient to authorise a linked device. */
export function deviceCompatibility(room: Pick<RoomView, 'knownSigners' | 'members'>,
  status: Pick<EngineStatus, 'deviceSupport' | 'online' | 'unidentifiedPeers'>) {
  const known = new Set([...room.knownSigners, ...room.members.map(m => m.pub), ...status.online.map(p => p.pub)])
  const self = room.members.find(m => m.isSelf)
  if (self) known.delete(self.pub)
  for (const m of room.members) if (m.inactive) known.delete(m.pub)
  const waiting = [...known].filter(pub => !status.deviceSupport.has(pub))
  const missing = room.members.filter(m => waiting.includes(m.pub))
  const unknown = status.unidentifiedPeers + waiting.length - missing.length
  return { compatible: !!self && waiting.length === 0 && unknown === 0, missing, unknown }
}
