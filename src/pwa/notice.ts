import { mediaLabel, type Snap } from '../messaging/media'
import type { BodyByType, InnerEvent } from '../protocol/schema'

export function describe(inner: InnerEvent) {
  if (inner.type === 'snap') return mediaLabel(inner.body as Snap)
  const { text } = inner.body as BodyByType['chat']
  return text.startsWith('🎲 ') ? 'Made a move' : text.length > 240 ? text.slice(0, 240) + '…' : text
}

/** One notification per chat, replaced by the newest message. */
export function showNotice(registration: ServiceWorkerRegistration, room: string, name: string, title: string | undefined, body: string) {
  return registration.showNotification(title ? `${name} in ${title}` : name, {
    body, tag: room, data: { room }, icon: 'icon-192.png', badge: 'icon-192.png', renotify: true,
  } as NotificationOptions)
}

export async function clearNotices(room: string) {
  const registration = await navigator.serviceWorker?.getRegistration()
  for (const n of await registration?.getNotifications?.({ tag: room }) ?? []) n.close()
}
