/**
 * Who runs a chat and who is in it, worked out by replaying signed events in
 * the order everyone agrees on. Nothing here is trusted from the network: an
 * admin change counts only if its author was an admin at that point, going back
 * to the person who made the chat.
 *
 * Removing someone or locking the chat replaces its key (see 'key' in
 * protocol/schema.ts), so they can't read anything written afterwards.
 */
import type { AdminBody } from '../protocol/schema'
import type { RoomRecord, StoredEvent } from '../storage/types'

export interface AdminNote {
  id: string
  ts: number
  lamport: number
  from: string
  /** what happened to whom */
  kind: 'removed' | 'locked' | 'unlocked' | 'admin' | 'unadmin' | 'added'
  who?: string
  name?: string
}

type KeyBody = Extract<AdminBody, { op: 'key' }>
const keyBody = (e: StoredEvent) => e.inner!.body as KeyBody

export interface RoomAccess {
  creator?: string
  admins: Set<string>
  locked: boolean
  /** An admin tried to lock the chat, but another change made at the same time won. */
  lostLock?: string
  /**
   * Removed by an admin. `from` is the first key change after which a new link
   * could bring them back, counted along `chain`.
   */
  removed: Map<string, { by: string; from: number }>
  /**
   * Who the current key was given to, plus whoever has written with it or been
   * added since. Nobody else counts: an unknown person still using an earlier
   * key could be someone removed under a new name. Undefined until the first change.
   */
  here?: Set<string>
  /** Let in by an admin but not here yet, with the name the admin knew. */
  invited: Map<string, string>
  /** Everyone in the chat who has introduced themselves. */
  members: Set<string>
  /** Whether every key change since the chat was made has been seen. */
  linked: boolean
  /** Names the current key. */
  topic: string
  /** Names of the keys that led to the current one, with the change that brought in each. */
  chain: { topic: string; change?: StoredEvent }[]
  /** Every key change by an admin, including ones another change won against. */
  changes: StoredEvent[]
  /** Earlier keys admins have passed on, with the key each was written under. */
  prevs: { topic: string; secret: string }[]
  notes: AdminNote[]
  /** Events that don't count, because their author wasn't in the chat. */
  hidden: Set<string>
}

export const byOrder = (a: StoredEvent, b: StoredEvent) =>
  a.lamport - b.lamport || a.ts - b.ts || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** Chats made before there were admins belong to whoever wrote in them first, which isn't us if we were invited. */
export function creatorOf(room: RoomRecord, events: StoredEvent[], self: string) {
  return room.creator ?? events.reduce<StoredEvent | undefined>((a, b) =>
    (room.inviterName && b.from === self) || (a && byOrder(a, b) <= 0) ? a : b, undefined)?.from
}

/**
 * Two admins can change the key at once, or one can do it before hearing of
 * the other's. Everyone settles on the longest run of changes, then the
 * earliest. The rest still remove who they meant to (see `mustRepeat`).
 */
function follow(changes: StoredEvent[], root: string): RoomAccess['chain'] {
  const after = new Map<string, StoredEvent[]>()
  for (const e of changes) after.set(keyBody(e).base, [...(after.get(keyBody(e).base) ?? []), e])
  const lengths = new Map<string, number>()
  const length = (topic: string): number => {
    const known = lengths.get(topic)
    if (known !== undefined) return known
    lengths.set(topic, 0) // a modified app could send changes in a circle
    const longest = Math.max(0, ...(after.get(topic) ?? []).map(e => 1 + length(keyBody(e).next)))
    lengths.set(topic, longest)
    return longest
  }
  const chain: RoomAccess['chain'] = [{ topic: root }]
  const seen = new Set([root])
  for (;;) {
    const [change] = (after.get(chain.at(-1)!.topic) ?? []).filter(e => !seen.has(keyBody(e).next)).sort((a, b) =>
      length(keyBody(b).next) - length(keyBody(a).next) || a.ts - b.ts || (a.id < b.id ? -1 : 1))
    if (!change) return chain
    const topic = keyBody(change).next
    seen.add(topic)
    chain.push({ topic, change })
  }
}

function reaches(changes: StoredEvent[], root: string, goal: string) {
  const found = new Set([root])
  for (let size = 0; size !== found.size;) {
    size = found.size
    for (const e of changes) if (found.has(keyBody(e).base)) found.add(keyBody(e).next)
  }
  return found.has(goal)
}

/** `events`: everything stored, in order. Of expired or pruned ones only who wrote them matters. */
export function accessOf(room: RoomRecord, events: StoredEvent[], self: string, creator = creatorOf(room, events, self)): RoomAccess {
  const first = replay(room, events, self, creator)
  const start = room.start ?? room.id
  const linked = reaches(first.changes, room.id, start)
  // Until the history from before we joined arrives, only changes from the key we joined with make sense.
  const chain = follow(first.changes, linked ? room.id : start)
  return { ...(first.changes.length ? replay(room, events, self, creator, chain) : first), changes: first.changes, linked, chain, topic: chain.at(-1)!.topic }
}

/** Without a chain, finds which changes were made by admins. With one, works out who is here and what counts. */
function replay(room: RoomRecord, events: StoredEvent[], self: string, creator: string | undefined, chain?: RoomAccess['chain']): RoomAccess {
  const a: RoomAccess = { creator, admins: new Set(creator ? [creator] : []), locked: false, removed: new Map(), invited: new Map(),
    members: new Set(), linked: false, topic: room.id, chain: [], changes: [], prevs: [], notes: [], hidden: new Set() }
  let at = 0
  let back = room.back
  const letIn = (who: string) => {
    a.removed.delete(who)
    a.here?.add(who)
  }
  /** Writes with a key that was made without them, so someone gave them a new link. */
  const returns = (who: string, topic: string) => {
    if (a.locked) return false
    if (!chain) return a.changes.slice(a.removed.get(who)!.from).some(c => keyBody(c).next === topic && !(who in keyBody(c).boxes))
    const n = chain.findIndex(k => k.topic === topic)
    const change = chain[n]?.change
    return n >= Math.max(at, a.removed.get(who)?.from ?? 0) && !!change && !(who in keyBody(change).boxes)
  }
  for (const e of events) {
    if (back !== undefined && e.lamport > back) {
      letIn(self)
      back = undefined
    }
    if (barred(a, e.from) && returns(e.from, e.k ?? room.id)) letIn(e.from)
    if (barred(a, e.from)) {
      a.hidden.add(e.id)
      continue
    }
    a.invited.delete(e.from)
    if (e.type === 'profile') a.members.add(e.from)
    const body = e.type === 'admin' ? e.inner?.body as AdminBody | undefined : undefined
    if (!body || body.op === 'invite') continue
    if (!a.admins.has(e.from)) {
      a.hidden.add(e.id)
      continue
    }
    const note = (kind: AdminNote['kind'], who?: string, name?: string) =>
      a.notes.push({ id: e.id + (who ?? ''), ts: e.ts, lamport: e.lamport, from: e.from, kind, who, name })
    switch (body.op) {
      case 'prev':
        a.prevs.push({ topic: e.k ?? room.id, secret: body.secret })
        break
      case 'admin':
        if (body.who === creator || a.admins.has(body.who) === body.on) break
        if (body.on) a.admins.add(body.who)
        else a.admins.delete(body.who)
        note(body.on ? 'admin' : 'unadmin', body.who)
        break
      case 'add':
        letIn(body.who)
        if (!a.members.has(body.who)) a.invited.set(body.who, body.name)
        note('added', body.who, body.name)
        break
      case 'open':
        if (a.locked) note('unlocked')
        a.locked = false
        delete a.lostLock
        break
      case 'key': {
        // Leaving out whoever made the chat would be a way to remove them.
        if (creator && !(creator in body.boxes)) {
          a.hidden.add(e.id)
          break
        }
        const n = chain?.findIndex(k => k.change === e) ?? -1
        for (const who of body.remove ?? []) {
          if (who === creator || a.removed.has(who)) continue
          a.removed.set(who, { by: e.from, from: chain ? n > 0 ? n : at + 1 : a.changes.length })
          a.admins.delete(who)
          a.here?.delete(who)
          a.invited.delete(who)
          note('removed', who)
        }
        a.changes.push(e)
        if (!chain) break
        if (n < 1) {
          if (body.lock && !a.locked) a.lostLock = e.from
          break
        }
        at = n
        a.here = new Set(Object.keys(body.boxes).filter(who => !a.removed.has(who)))
        for (const who of a.invited.keys()) if (!a.here.has(who)) a.invited.delete(who)
        if (body.lock) {
          delete a.lostLock
          if (!a.locked) note('locked')
          a.locked = true
        }
      }
    }
  }
  if (back !== undefined) letIn(self)
  for (const set of [a.members, a.admins]) for (const who of set) if (barred(a, who)) set.delete(who)
  return a
}

/** Whether this person can't take part any more, or never could. */
export const barred = (a: RoomAccess, pub: string) => a.removed.has(pub) || (!!a.here && !a.here.has(pub))

/** Whether something written with this key would let them in. */
export const lets = (a: RoomAccess, pub: string, topic: string) => {
  const n = a.chain.findIndex(k => k.topic === topic)
  return !a.locked && n > 0 && n >= Math.max(a.chain.length - 1, a.removed.get(pub)?.from ?? 0)
}

/** Another change won, so someone who was removed still has the key, or the chat isn't locked. By whom, or undefined. */
export function mustRepeat(a: RoomAccess) {
  const last = a.chain.length - 1
  const change = a.chain[last]?.change
  for (const [who, { by, from }] of a.removed)
    if (from > last || (change && who in keyBody(change).boxes)) return { by, lock: a.lostLock ? true as const : undefined }
  return a.lostLock ? { by: a.lostLock, lock: true as const } : undefined
}
