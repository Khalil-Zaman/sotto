import { mediaLabel, type Snap } from '../messaging/media'
import type { BodyByType, InnerEvent } from '../protocol/schema'

export const notifies = (type: string) => type === 'chat' || type === 'snap' || type === 'thread'

/** Seat lists and card moves mean nothing in a notification, and could give a hand away. */
function describeMove(text: string) {
  if (/ · (Tap to play|Join the table)$/.test(text)) return text.slice(3)
  if (/^🎲 (Dealt cards|Started) for /.test(text)) return 'Started the game'
  if (text.startsWith('🎲 Joined the table')) return 'Joined the game'
  if (text === '🎲 Ended the game') return 'Ended the game'
  return text === '🎲 Resigned' ? 'Resigned' : 'Made a move'
}

export function describe(inner: InnerEvent) {
  if (inner.type === 'snap') return mediaLabel(inner.body as Snap)
  if (inner.type === 'thread' && (inner.body as BodyByType['thread']).award) return 'Picked a winner'
  const { text } = inner.body as BodyByType['chat']
  return text.startsWith('🎲 ') ? describeMove(text) : text.length > 240 ? text.slice(0, 240) + '…' : text
}

/** One notification per chat, replaced by the newest message. The same message never buzzes twice. */
export async function showNotice(registration: ServiceWorkerRegistration, room: string, name: string, title: string | undefined, body: string, id?: string) {
  const shown = id && await registration.getNotifications?.({ tag: room }).catch(() => [])
  if (shown && shown.some(n => (n.data as { id?: string } | undefined)?.id === id)) return
  return registration.showNotification(title ? `${name} in ${title}` : name, {
    body, tag: room, data: { room, id }, icon: 'icon-192.png', badge: 'icon-192.png', renotify: true,
  } as NotificationOptions)
}

export async function clearNotices(room: string) {
  const registration = await navigator.serviceWorker?.getRegistration()
  for (const n of await registration?.getNotifications?.({ tag: room }) ?? []) n.close()
}
