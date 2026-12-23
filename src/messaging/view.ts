/**
 * Pure projection from stored events to what the UI shows. Because receipts,
 * reactions, profiles and titles are all derived here at read time, events can
 * arrive in any order and the result is the same.
 */
import { accessOf, byOrder, creatorOf, type AdminNote } from './admin'
import { mediaView, mediaLabel } from './media'
import { roomGames } from './games'
import type { AdminBody, BodyByType } from '../protocol/schema'
import type { RoomRecord, StoredEvent } from '../storage/types'

export type DeliveryState = 'pending' | 'queued' | 'sent' | 'delivered' | 'read'

export interface MemberView {
  pub: string
  name: string
  emoji: string
  color: string
  isSelf: boolean
  online: boolean
  /** this device stopped waiting for them, and they haven't been back since */
  inactive: boolean
  /** another member uses the same display name: show the safety code */
  nameClash: boolean
  admin: boolean
}

export interface ReactionView {
  emoji: string
  count: number
  mine: boolean
  by: string[]
}

export interface MessageView {
  id: string
  from: string
  mine: boolean
  text: string
  ts: number
  lamport: number
  replyTo?: { id: string; from?: string; text?: string }
  reactions: ReactionView[]
  /** own messages only */
  state?: DeliveryState
  queued?: boolean
  deliveredTo: string[]
  readBy: string[]
  /** A game move that didn't count, e.g. a concurrent move reached the same turn first. */
  superseded?: boolean
}

export interface RoomView extends ReturnType<typeof mediaView>, ReturnType<typeof roomGames> {
  id: string
  title: string
  /** title came from a 'room' event rather than being inferred */
  hasExplicitTitle: boolean
  members: MemberView[]
  /** Not in the chat any more. Their messages stay, so their names do too. */
  former: MemberView[]
  creator?: string
  /** Only admins can let people in. */
  locked: boolean
  /** Whether we run this chat. */
  admin: boolean
  /** We were removed. */
  out: boolean
  invited: { pub: string; name: string }[]
  adminNotes: AdminNote[]
  /** Other chats someone here wants to add us to. */
  asks: { id: string; from: string; box: string }[]
  /** Includes authors whose profiles were pruned or have not arrived yet. */
  knownSigners: Set<string>
  messages: MessageView[]
  gameLog: Map<string, MessageView[]>
  unread: number
  last?: MessageView
}

const FALLBACK_PROFILE = { name: 'Someone', emoji: '🙂', color: '#64748b' }

export function buildRoomView(
  room: RoomRecord,
  events: StoredEvent[],
  selfPub: string,
  onlinePubs: ReadonlySet<string> = new Set(),
  previous?: RoomView
): RoomView {
  const all = events.filter((e) => !e.gone && e.inner).sort(byOrder)
  const access = accessOf(room, all, selfPub, creatorOf(room, events, selfPub))
  const live = all.filter(e => !access.hidden.has(e.id))

  // latest profile per sender, latest room title
  const profiles = new Map<string, BodyByType['profile']>()
  let titleEvent: StoredEvent | undefined
  const delivered = new Map<string, Set<string>>()
  const read = new Map<string, Set<string>>()
  const reactionLatest = new Map<string, { lamport: number; on: boolean; emoji: string; from: string; target: string }>()
  const add = (map: Map<string, Set<string>>, id: string, pub: string) => {
    let s = map.get(id)
    if (!s) map.set(id, (s = new Set()))
    s.add(pub)
  }

  for (const e of live) {
    const inner = e.inner!
    switch (inner.type) {
      case 'profile':
        profiles.set(e.from, inner.body as BodyByType['profile'])
        break
      case 'room':
        titleEvent = e
        break
      case 'receipt': {
        const body = inner.body as BodyByType['receipt']
        body.delivered.forEach((id) => add(delivered, id, e.from))
        body.read.forEach((id) => {
          add(read, id, e.from)
          add(delivered, id, e.from)
        })
        break
      }
      case 'reaction': {
        const body = inner.body as BodyByType['reaction']
        const key = `${body.target}\n${e.from}\n${body.emoji}`
        const prev = reactionLatest.get(key)
        if (!prev || prev.lamport <= e.lamport) {
          reactionLatest.set(key, { lamport: e.lamport, on: body.on, emoji: body.emoji, from: e.from, target: body.target })
        }
        break
      }
    }
  }

  // members: anyone who has published a profile and wasn't removed, plus ourselves
  const memberPubs = new Set<string>([selfPub, ...access.members])
  const nameCount = new Map<string, number>()
  for (const pub of memberPubs) {
    const n = (profiles.get(pub)?.name ?? FALLBACK_PROFILE.name).trim().toLowerCase()
    nameCount.set(n, (nameCount.get(n) ?? 0) + 1)
  }
  const lastTs = new Map<string, number>()
  for (const e of events) lastTs.set(e.from, Math.max(lastTs.get(e.from) ?? 0, e.ts))
  const inactive = (pub: string) => {
    const since = room.inactive?.[pub]
    return since !== undefined && !onlinePubs.has(pub) && (lastTs.get(pub) ?? 0) <= since
  }
  const person = (pub: string): MemberView => {
    const p = profiles.get(pub) ?? FALLBACK_PROFILE
    return {
      pub,
      name: p.name,
      emoji: p.emoji,
      color: p.color,
      isSelf: pub === selfPub,
      online: pub !== selfPub && onlinePubs.has(pub),
      inactive: pub !== selfPub && inactive(pub),
      nameClash: memberPubs.has(pub) && (nameCount.get(p.name.trim().toLowerCase()) ?? 0) > 1,
      admin: access.admins.has(pub),
    }
  }
  const members = [...memberPubs].map(person)
  const former = [...profiles.keys()].filter(pub => !memberPubs.has(pub)).map(person)
  members.sort((a, b) => Number(b.isSelf) - Number(a.isSelf) || a.name.localeCompare(b.name))
  const others = members.filter((m) => !m.isSelf && !m.inactive).map((m) => m.pub)

  // reactions grouped per target
  const reactionsByTarget = new Map<string, Map<string, string[]>>()
  for (const r of reactionLatest.values()) {
    if (!r.on) continue
    let byEmoji = reactionsByTarget.get(r.target)
    if (!byEmoji) reactionsByTarget.set(r.target, (byEmoji = new Map()))
    const list = byEmoji.get(r.emoji) ?? []
    list.push(r.from)
    byEmoji.set(r.emoji, list)
  }

  const chats = live.filter((e) => e.type === 'chat')
  const chatById = new Map(chats.map((e) => [e.id, e]))

  const messages: MessageView[] = chats.map((e) => {
    const body = e.inner!.body as BodyByType['chat']
    const mine = e.from === selfPub
    const deliveredTo = [...(delivered.get(e.id) ?? [])].filter((p) => p !== e.from)
    const readBy = [...(read.get(e.id) ?? [])].filter((p) => p !== e.from)
    const view: MessageView = {
      id: e.id,
      from: e.from,
      mine,
      text: body.text,
      ts: e.ts,
      lamport: e.lamport,
      reactions: [...(reactionsByTarget.get(e.id) ?? [])].map(([emoji, by]) => ({
        emoji,
        by,
        count: by.length,
        mine: by.includes(selfPub),
      })),
      deliveredTo,
      readBy,
    }
    if (body.replyTo) {
      const quoted = chatById.get(body.replyTo)
      view.replyTo = quoted
        ? { id: body.replyTo, from: quoted.from, text: (quoted.inner!.body as BodyByType['chat']).text }
        : { id: body.replyTo }
    }
    if (mine) {
      view.state = deliveryState(e, others, deliveredTo, readBy)
      if ((e.queuedUntil ?? 0) > Date.now()) view.queued = true
    }
    return view
  })

  const games = roomGames(messages, previous?.id === room.id ? previous : undefined)
  const media = mediaView(live, selfPub, room.openedDirect)
  for (const snap of media.snaps) {
    snap.reactions = [...(reactionsByTarget.get(snap.id) ?? [])].map(([emoji, by]) => ({
      emoji, count: by.length, mine: by.includes(selfPub),
    }))
  }
  const gameLog = new Map<string, MessageView[]>()
  const timeline = messages.filter(m => {
    let game = games.byMessage.get(m.id)
    if (!game && m.text.startsWith('🎲 ') && m.replyTo) {
      // A move that replied into a game but wasn't accepted, usually because
      // another device's move for the same turn sorted first after an offline
      // fork. Keep it in that game's history, marked, rather than in the chat.
      game = games.byMessage.get(m.replyTo.id)
      if (game) m.superseded = true
    }
    if (!game || game.id === m.id) return true
    const log = gameLog.get(game.id) ?? []
    log.push(m)
    gameLog.set(game.id, log)
    return false
  })
  for (const notes of media.notes.values()) {
    for (const note of notes) {
      const votes = reactionsByTarget.get(note.id)?.get('👍') ?? []
      note.votes = votes.filter(v => v !== note.from)
    }
  }
  const timelineIds = new Set(timeline.map(m => m.id))
  for (const s of media.snaps) timelineIds.add(s.id)
  const unread = live.filter(e => e.from !== selfPub && e.receivedAt > room.lastReadAt &&
    timelineIds.has(e.id)).length

  const titleBody = titleEvent?.inner?.body as BodyByType['room'] | undefined
  const explicit = titleBody?.title.trim()
  const otherNames = members.filter((m) => !m.isSelf).map((m) => m.name)
  const title =
    explicit ||
    room.inviteTitle ||
    (otherNames.length ? otherNames.join(', ') : room.inviterName ? `Chat with ${room.inviterName}` : 'New chat')

  const view: RoomView = { id: room.id, title, hasExplicitTitle: Boolean(explicit), members, former,
    locked: access.locked, admin: access.admins.has(selfPub), out: room.out !== undefined, adminNotes: access.notes,
    invited: [...access.invited].map(([pub, name]) => ({ pub, name })),
    asks: live.flatMap(e => {
      const body = e.type === 'admin' ? e.inner!.body as AdminBody : undefined
      return body?.op === 'invite' && body.who === selfPub ? [{ id: e.id, from: e.from, box: body.box }] : []
    }),
    knownSigners: new Set(events.map(e => e.from).filter(pub => !access.removed.has(pub))), messages: timeline, gameLog, unread, ...games, ...media }
  if (access.creator) view.creator = access.creator
  const last = timeline.at(-1)
  if (last) view.last = last
  const snap = media.snaps.at(-1)
  if (snap && (!last || snap.ts > last.ts)) {
    view.last = { id: snap.id, ts: snap.ts, text: mediaLabel(snap), from: snap.from, mine: snap.from === selfPub,
      reactions: [], readBy: [], deliveredTo: [], lamport: 0 }
  }
  return view
}

/**
 * Delivery state for one of our own messages. Never claims more than the
 * evidence: 'sent' needs a peer ack, 'delivered'/'read' need a signed receipt
 * from every other known member (the caller leaves out inactive ones).
 */
export function deliveryState(
  e: Pick<StoredEvent, 'acked' | 'queuedUntil'>,
  others: string[],
  deliveredTo: string[],
  readBy: string[]
): DeliveryState {
  if (others.length > 0 && others.every((p) => readBy.includes(p))) return 'read'
  if (others.length > 0 && others.every((p) => deliveredTo.includes(p))) return 'delivered'
  if (e.acked || deliveredTo.length > 0) return 'sent'
  return (e.queuedUntil ?? 0) > Date.now() ? 'queued' : 'pending'
}

/** Someone in the chat, or who used to be. */
export const personIn = (room: Pick<RoomView, 'members' | 'former'>, pub: string) =>
  room.members.find(m => m.pub === pub) ?? room.former.find(m => m.pub === pub)
