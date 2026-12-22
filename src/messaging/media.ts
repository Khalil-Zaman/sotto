import { fromB64u, toB64u } from '../crypto/encoding'
import { SNAP_LIFETIME_MS, LIMITS, type SnapBody, type ThreadBody, type BodyByType, type Mode } from '../protocol/schema'
import type { OpenedDirect, StoredEvent } from '../storage/types'
import type { RoomEngine } from './engine'

export interface Snap extends SnapBody {
  reactions: { emoji: string; count: number; mine: boolean }[]
  id: string
  from: string
  ts: number
  lamport: number
  exp?: number
  data: string[]
  opened: string[]
  acked: boolean
  queued?: boolean
}
export interface Note extends ThreadBody { votes: string[]; id: string; from: string; ts: number }

export const challengeNames = { draw: 'Draw & Guess', caption: 'Caption This', hunt: 'Photo Hunt' }
export type Challenge = keyof typeof challengeNames
export const challenge = (mode: Mode): mode is Challenge => mode === 'draw' || mode === 'caption' || mode === 'hunt'
export const limited = (mode: Mode) => mode === 'once' || mode === 'ten'
export const mediaLabel = (s: Snap) => challenge(s.mode) ? challengeNames[s.mode] :
  s.mime.startsWith('video') ? 'Video' : s.mime.startsWith('audio') ? 'Voice note' : 'Photo'

/**
 * openedDirect: direct snaps this device privately knows were opened. Private
 * receipts can't be read by anyone else, so other members never learn who
 * opened a direct snap.
 */
export function mediaView(live: StoredEvent[], self: string, openedDirect: OpenedDirect[] = []) {
  const parts = new Map<string, StoredEvent>()
  const viewers = new Map<string, Set<string>>()
  const notes = new Map<string, Note[]>()
  const snaps: Snap[] = []
  for (const e of live) {
    if (e.type === 'part') parts.set(e.id, e)
    if (e.type === 'opened' && 'target' in e.inner!.body) {
      const { target } = e.inner!.body
      const pubs = viewers.get(target) ?? new Set<string>()
      pubs.add(e.from)
      viewers.set(target, pubs)
    }
    if (e.type === 'thread') {
      const body = e.inner!.body as ThreadBody
      const list = notes.get(body.root) ?? []
      list.push({ ...body, votes: [], id: e.id, from: e.from, ts: e.ts })
      notes.set(body.root, list)
    }
  }
  for (const o of openedDirect) {
    const pubs = viewers.get(o.id) ?? new Set<string>()
    pubs.add(o.by)
    viewers.set(o.id, pubs)
  }
  for (const e of live) {
    if (e.type !== 'snap') continue
    const body = e.inner!.body as SnapBody
    if (body.to && body.to !== self && e.from !== self) continue
    const data: string[] = []
    for (const id of body.parts) {
      const part = parts.get(id)
      if (part && part.from === e.from && part.exp === e.exp && part.seq < e.seq) {
        data.push((part.inner!.body as BodyByType['part']).data)
      }
    }
    snaps.push({ ...body, reactions: [], id: e.id, from: e.from, ts: e.ts, lamport: e.lamport, exp: e.exp, data,
      opened: [...(viewers.get(e.id) ?? [])], acked: !!e.acked, queued: (e.queuedUntil ?? 0) > Date.now() })
  }
  return { snaps, notes }
}

const partBytes = LIMITS.partChars * 3 / 4
export const maxBytes = partBytes * LIMITS.parts
export async function sendMedia(engine: RoomEngine, bytes: Uint8Array, body: Omit<SnapBody, 'parts'>,
  progress: (percent: number) => void = () => {}, now = Date.now()) {
  if (body.to) {
    if (!limited(body.mode) && body.mode !== 'day') throw Error('Choose a private snap that expires within 24 hours.')
    bytes = await engine.sealDirect(body.to, body.caption, bytes)
    body = { ...body, caption: '', enc: 3 }
  }
  if (!bytes.length || bytes.length > maxBytes) throw new Error('Choose a smaller file (up to 1 MB).')
  const exp = limited(body.mode) || body.mode === 'day' || body.mode === 'story' ? now + SNAP_LIFETIME_MS : undefined
  const parts: string[] = []
  for (let i = 0; i < bytes.length; i += partBytes) {
    const data = toB64u(bytes.subarray(i, i + partBytes))
    const part = await engine.publish('part', { data }, { exp })
    parts.push(part.id)
    progress(Math.min(99, Math.round(100 * (i + partBytes) / bytes.length)))
  }
  return engine.publish('snap', { ...body, parts }, { exp })
}

export function decodeMedia(s: Snap) {
  if (s.parts.length !== s.data.length) throw new Error('Waiting for the rest of this snap')
  return s.data.map(fromB64u)
}
