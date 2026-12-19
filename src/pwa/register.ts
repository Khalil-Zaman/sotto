/**
 * Service worker registration with a user-confirmed update: a new version is
 * downloaded in the background and only activated when the user taps Reload,
 * so an update never swaps code under an open conversation.
 */
import { registerSW } from 'virtual:pwa-register'

type Listener = (ready: boolean) => void
let updateReady = false
let doUpdate: ((reload?: boolean) => Promise<void>) | null = null
const listeners = new Set<Listener>()

export function startPwa() {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return
  doUpdate = registerSW({
    immediate: true,
    onNeedRefresh() {
      updateReady = true
      listeners.forEach((l) => l(true))
    },
    onRegisteredSW(_url, registration) {
      // check for updates hourly and whenever the app comes back to the foreground
      if (!registration) return
      setInterval(() => void registration.update(), 60 * 60 * 1000)
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') void registration.update()
      })
    },
  })
}

export function onUpdateReady(l: Listener) {
  listeners.add(l)
  l(updateReady)
  return () => {
    listeners.delete(l)
  }
}

export function applyUpdate() {
  void doUpdate?.(true)
}
