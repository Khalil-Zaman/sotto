/// <reference lib="webworker" />
import { openDB } from 'idb'
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { deriveRoomKeys } from '../crypto/room'
import { openEvent } from '../crypto/seal'
import { isPushPayload, isRoomId } from '../protocol/schema'
import type { RoomRecord, SelfRecord } from '../storage/types'
import { putShared } from '../storage/imports'
import { describe, notifies, showNotice } from './notice'

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: (string | { url: string; revision: string | null })[] }

precacheAndRoute(self.__WB_MANIFEST)
cleanupOutdatedCaches()
registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html')))
// A file shared from another app. It is kept on this device for the import screen and goes nowhere else.
registerRoute(({ url }) => url.href === new URL('share', self.registration.scope).href, async ({ request }) => {
  const files = (await request.formData()).getAll('chat').filter(f => f instanceof File)
  // WhatsApp sends a one-line note along with the chat. Chrome makes that a file too, so take the biggest.
  const file = files.sort((a, b) => b.size - a.size)[0]
  if (file && file.size < 2 ** 31) await putShared(file)
  return Response.redirect('./#/import', 303)
}, 'POST')
// Updates wait until the user taps Reload.
self.addEventListener('message', (e) => {
  if (e.data?.type === 'SKIP_WAITING') void self.skipWaiting()
})

const week = 7 * 86400_000
const windows = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true })

/** Read-only, and never creates or upgrades the app's database. */
async function load(roomId: string) {
  const db = await openDB('sotto', undefined, { upgrade: (_db, _old, _new, tx) => tx.abort() })
  try {
    return { room: await db.get('rooms', roomId) as RoomRecord | undefined, me: await db.get('self', 'self') as SelfRecord | undefined }
  } finally {
    db.close()
  }
}

/** What to show, or undefined if this isn't a genuine message for a chat on this device. */
async function read(raw: unknown) {
  if (!isPushPayload(raw)) return
  const { room, me } = await load(raw.r)
  if (!room || !me) return
  const notice = { room: room.id, name: raw.n, title: raw.t, body: 'New message', id: undefined as string | undefined }
  if (!raw.e) return notice
  // The message proves itself: encrypted with the room key and signed by its author.
  const opened = await openEvent(raw.e, (await deriveRoomKeys(room.secret)).encKey, room.id)
  if (!opened.ok || !notifies(opened.inner.type) ||
      opened.inner.from === me.identity.publicKey || opened.inner.ts + week < Date.now()) return
  return { ...notice, body: describe(opened.inner), id: raw.e.id }
}

self.addEventListener('push', (e) => {
  e.waitUntil((async () => {
    let raw: unknown
    let notice: Awaited<ReturnType<typeof read>>
    try { raw = e.data?.json(); notice = await read(raw) } catch { /* shown as generic below */ }
    if ((raw as { test?: unknown } | undefined)?.test === true)
      return self.registration.showNotification('Sotto', { body: 'Notifications are working.', tag: 'test', renotify: true, icon: 'icon-192.png' } as NotificationOptions)
    // Safari withdraws permission if a push shows nothing, so only others may stay
    // quiet. Installed iPhone apps don't say "Safari", only the engine's name.
    const apple = /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Android/.test(navigator.userAgent)
    if (!apple && (await windows()).some(c => c.visibilityState === 'visible')) return
    if (notice) await showNotice(self.registration, notice.room, notice.name, notice.title, notice.body, notice.id)
    else await self.registration.showNotification('Sotto', { body: 'New activity', tag: 'sotto', icon: 'icon-192.png' })
    // Chats with news, until the app opens and counts properly.
    await self.navigator.setAppBadge?.((await self.registration.getNotifications()).length).catch(() => undefined)
  })())
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const room: unknown = e.notification.data?.room
  e.waitUntil((async () => {
    const [open] = await windows()
    // Reuse the open window: only one tab can run the app.
    if (open) {
      if (isRoomId(room)) open.postMessage({ openRoom: room })
      await open.focus()
    } else await self.clients.openWindow(isRoomId(room) ? `./#/c/${room}` : './')
  })())
})
