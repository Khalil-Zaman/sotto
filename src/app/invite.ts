/**
 * Invite links: https://<host>/<path>#join=<secret>[&n=<inviter>][&t=<title>][&c=<creator>][&r=<chat id>&l=<clock>]
 *
 * r and l are there once the chat's key has changed, when the id no longer follows from it.
 *
 * Everything after '#' stays in the browser: it is never sent to the static
 * host, to relays or to analytics (there is none). The app reads it once and
 * immediately replaces the history entry so the secret doesn't linger in
 * browser history.
 */
import { isRoomSecret } from '../crypto/room'
import { isPublicKey } from '../crypto/identity'
import { isRoomId, LIMITS } from '../protocol/schema'

export interface Invite {
  secret: string
  inviterName?: string
  title?: string
  creator?: string
  roomId?: string
  /** the chat's clock when the invite was made */
  lamport?: number
}

export function buildInviteLink(base: string, invite: Invite): string {
  const params = new URLSearchParams()
  params.set('join', invite.secret)
  if (invite.inviterName) params.set('n', invite.inviterName.slice(0, LIMITS.displayNameChars))
  if (invite.title) params.set('t', invite.title.slice(0, LIMITS.roomTitleChars))
  if (invite.creator) params.set('c', invite.creator)
  if (invite.roomId) {
    params.set('r', invite.roomId)
    params.set('l', String(invite.lamport ?? 0))
  }
  return `${base}#${params.toString()}`
}

export function parseInviteHash(hash: string): Invite | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash
  if (!raw.startsWith('join=')) return null
  const params = new URLSearchParams(raw)
  const secret = params.get('join')
  if (!isRoomSecret(secret)) return null
  const clean = (v: string | null, max: number) => {
    const s = v?.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max)
    return s || undefined
  }
  const invite: Invite = { secret }
  const n = clean(params.get('n'), LIMITS.displayNameChars)
  const t = clean(params.get('t'), LIMITS.roomTitleChars)
  if (n) invite.inviterName = n
  if (t) invite.title = t
  const c = params.get('c')
  const r = params.get('r')
  const l = Number(params.get('l'))
  if (isPublicKey(c)) invite.creator = c
  if (r !== null) {
    if (!isRoomId(r) || !Number.isSafeInteger(l) || l < 0) return null
    invite.roomId = r
    invite.lamport = l
  }
  return invite
}

/** The app's own URL without any fragment, used as the base for invite links. */
export function appBaseUrl(): string {
  return location.origin + location.pathname
}
