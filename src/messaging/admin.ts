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

export interface RoomAccess {
  creator?: string
  admins: Set<string>
  locked: boolean
  /**
   * Can't write here. `by` removed them; `since` names the keys brought in
   * without them. Someone who writes under one of those was given a new link,
   * so while the chat is open they are back in.
   */
  removed: Map<string, { by: string; since: Set<string> }>
  /** While locked, the only people who can write. */
  allowed: Set<string>
  /** Let in by an admin but not here yet, with the name the admin knew. */
  invited: Map<string, string>
  /** Everyone who has introduced themselves and hasn't been removed. */
  members: Set<string>
  /** Whether every key change since the chat was made has been seen. */
  linked: boolean
  /** Names the current key. */
  topic: string
  /** The change that brought it in. */
  change?: StoredEvent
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

/** `live`: stored events with their contents, in order. */
export function accessOf(room: RoomRecord, live: StoredEvent[], self: string, creator = creatorOf(room, live, self)): RoomAccess {
  const start = room.start ?? room.id
  const a: RoomAccess = { creator, admins: new Set(creator ? [creator] : []), locked: false, removed: new Map(), allowed: new Set(),
    invited: new Map(), members: new Set(), linked: start === room.id, topic: room.id, notes: [], hidden: new Set() }
  // Until the history from before we joined arrives, only changes from the key we joined with make sense.
  let back = room.back
  const letIn = (who: string) => {
    a.removed.delete(who)
    a.allowed.add(who)
  }
  for (const e of live) {
    if (back !== undefined && e.lamport > back) {
      letIn(self)
      back = undefined
    }
    const body = e.type === 'admin' ? e.inner!.body as AdminBody : undefined
    if (!a.locked && a.removed.get(e.from)?.since.has(e.k ?? room.id)) letIn(e.from)
    if (a.removed.has(e.from) || (a.locked && !a.allowed.has(e.from))) {
      a.hidden.add(e.id)
      continue
    }
    a.invited.delete(e.from)
    if (e.type === 'profile') a.members.add(e.from)
    if (!body || body.op === 'invite' || body.op === 'prev') continue
    if (!a.admins.has(e.from)) {
      a.hidden.add(e.id)
      continue
    }
    const note = (kind: AdminNote['kind'], who?: string, name?: string) =>
      a.notes.push({ id: e.id + (who ?? ''), ts: e.ts, lamport: e.lamport, from: e.from, kind, who, name })
    switch (body.op) {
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
        break
      case 'key': {
        // Two admins can do this at once. The first in order sets the key, and
        // both still remove who they meant to (see `mustRepeat`).
        for (const who of body.remove ?? []) {
          if (who === creator || a.removed.has(who)) continue
          a.removed.set(who, { by: e.from, since: new Set() })
          a.admins.delete(who)
          a.allowed.delete(who)
          a.invited.delete(who)
          note('removed', who)
        }
        if (body.lock && !a.locked) {
          a.locked = true
          a.allowed = new Set(Object.keys(body.boxes).filter(who => !a.removed.has(who)))
          note('locked')
        }
        if (body.base === a.topic || (!a.linked && body.base === start)) {
          a.topic = body.next
          a.change = e
          if (body.base === start) a.linked = true
          for (const [who, { since }] of a.removed) if (!(who in body.boxes)) since.add(body.next)
        }
        if (a.topic === start) a.linked = true
      }
    }
  }
  if (back !== undefined) letIn(self)
  if (!a.linked) a.topic = start
  for (const who of a.members) if (a.removed.has(who) || (a.locked && !a.allowed.has(who))) a.members.delete(who)
  return a
}

/** Whether this person can't take part any more. */
export const barred = (a: RoomAccess, pub: string) => a.removed.has(pub) || (a.locked && !a.allowed.has(pub))

/** Another admin's change won, and gave its key to someone we had removed. */
export function mustRepeat(a: RoomAccess, self: string) {
  const holders = (a.change?.inner?.body as Extract<AdminBody, { op: 'key' }> | undefined)?.boxes ?? {}
  return [...a.removed].some(([who, { by }]) => by === self && who in holders)
}
