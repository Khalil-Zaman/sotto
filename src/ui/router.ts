import { useSyncExternalStore } from 'react'
import { isSoloGame, type SoloGame } from '../messaging/solo'

/**
 * Hash routing, so the app works on any static host with no rewrites:
 *   #/                 conversation list
 *   #/c/<roomId>       chat
 *   #/c/<roomId>/info  chat details
 *   #/settings         settings
 *   #/import           bring in a WhatsApp chat
 *   #/w/<id>           one that was brought in
 *   #/solo             games against the computer
 *   #/solo/<game>      one of them
 * Invite links (#join=...) are handled before routing and then replaced.
 */
export type Route =
  | { name: 'home' }
  | { name: 'chat'; roomId: string }
  | { name: 'info'; roomId: string }
  | { name: 'settings' }
  | { name: 'solo'; game?: SoloGame }
  | { name: 'import' }
  | { name: 'imported'; id: string }

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#/, '')
  const chat = /^\/c\/([A-Za-z0-9_-]{22})(\/info)?$/.exec(path)
  if (chat) return chat[2] ? { name: 'info', roomId: chat[1]! } : { name: 'chat', roomId: chat[1]! }
  const solo = /^\/solo(?:\/(\w+))?$/.exec(path)
  if (solo) return isSoloGame(solo[1]) ? { name: 'solo', game: solo[1] } : { name: 'solo' }
  const imported = /^\/w\/([0-9a-f-]{36})$/.exec(path)
  if (imported) return { name: 'imported', id: imported[1]! }
  if (path === '/import') return { name: 'import' }
  if (path === '/settings') return { name: 'settings' }
  return { name: 'home' }
}

export function routeHash(route: Route): string {
  switch (route.name) {
    case 'home':
      return '#/'
    case 'chat':
      return `#/c/${route.roomId}`
    case 'info':
      return `#/c/${route.roomId}/info`
    case 'settings':
      return '#/settings'
    case 'import':
      return '#/import'
    case 'imported':
      return '#/w/' + route.id
    case 'solo':
      return '#/solo' + (route.game ? '/' + route.game : '')
  }
}

/** In-app depth is stored on each history entry, so Back never leaves the app. */
const depthOf = (state: unknown) =>
  typeof state === 'object' && state !== null && typeof (state as { d?: unknown }).d === 'number'
    ? (state as { d: number }).d
    : 0

export function navigate(route: Route, options: { replace?: boolean } = {}) {
  const hash = routeHash(route)
  if (location.hash === hash) return
  const depth = depthOf(history.state)
  if (options.replace) {
    history.replaceState({ d: depth }, '', hash)
  } else {
    history.pushState({ d: depth + 1 }, '', hash)
  }
  window.dispatchEvent(new HashChangeEvent('hashchange'))
}

/** Go back within the app if we came from it, else replace with the fallback. */
export function goBack(fallback: Route = { name: 'home' }) {
  if (depthOf(history.state) > 0) history.back()
  else navigate(fallback, { replace: true })
}

const subscribe = (cb: () => void) => {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => location.hash)
  return parseRoute(hash)
}

/** One-shot request for the chat screen to open its invite sheet (after creating a chat). */
const inviteKey = 'sotto.invite' // survives a reload
export const requestInviteSheet = (roomId: string) => sessionStorage.setItem(inviteKey, roomId)
export const hasInviteRequest = (roomId: string) => sessionStorage.getItem(inviteKey) === roomId
export const clearInviteRequest = (roomId: string) => {
  if (hasInviteRequest(roomId)) sessionStorage.removeItem(inviteKey)
}
