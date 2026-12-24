import { lazy, Suspense, useEffect, useReducer, useState } from 'react'
import { parseInviteHash } from '../app/invite'
import { needsName } from '../app/names'
import { isRoomId } from '../protocol/schema'
import { applyUpdate, onUpdateReady } from '../pwa/register'
import { alerts } from './alerts'
import { useController, useSnapshot } from './context'
import { navigate, useRoute } from './router'
import { Button, Spinner } from './components/common'

import { Relink } from './components/Asks'
import { Moved } from './components/Moved'
import { PausedMove } from './components/MoveChats'
import { HomeScreen } from './screens/HomeScreen'
import { NameScreen } from './screens/NameScreen'
import { SettingsScreen } from './screens/SettingsScreen'

const RoomInfoScreen = lazy(() => import('./screens/RoomInfoScreen').then(m => ({ default: m.RoomInfoScreen })))
const ImportScreen = lazy(() => import('./screens/ImportScreen').then(m => ({ default: m.ImportScreen })))
const ImportedScreen = lazy(() => import('./screens/ImportedScreen').then(m => ({ default: m.ImportedScreen })))
const SoloScreen = lazy(() => import('./screens/SoloScreen').then(m => ({ default: m.SoloScreen })))
const ChatScreen = lazy(() => import('./screens/ChatScreen').then(m => ({ default: m.ChatScreen })))

export function App() {
  const snap = useSnapshot()
  const controller = useController()
  const route = useRoute()
  const [joinError, setJoinError] = useState('')
  const [invited, setInvited] = useState(false)
  const unnamed = snap.phase === 'ready' && !!snap.self && needsName(snap.self.profile.name)

  // Invite links: import once, then replace the history entry so the secret
  // doesn't stay in browser history or get re-shared from the address bar.
  useEffect(() => {
    if (snap.phase !== 'ready' && snap.phase !== 'paused') return
    const handle = () => {
      if (!location.hash.startsWith('#join=')) return
      const invite = parseInviteHash(location.hash)
      // The link stays in the address until they have a name to join with.
      if (invite && unnamed) return setInvited(true)
      history.replaceState(null, '', location.pathname + location.search + '#/')
      if (snap.phase === 'paused') return
      if (!invite) {
        setJoinError('That invite link is incomplete or damaged. Ask for a new one.')
        window.dispatchEvent(new HashChangeEvent('hashchange'))
        return
      }
      void controller.joinInvite(invite).then((roomId) => {
        void controller.requestPersistence()
        navigate({ name: 'chat', roomId }, { replace: true })
      })
    }
    handle()
    window.addEventListener('hashchange', handle)
    return () => window.removeEventListener('hashchange', handle)
  }, [snap.phase, controller, unnamed])

  // The number on the app icon.
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    window.addEventListener('sotto-seen', redraw)
    return () => window.removeEventListener('sotto-seen', redraw)
  }, [])
  const waiting = snap.phase === 'ready' ? snap.rooms.reduce((n, room) => n + alerts(room).all, 0) :
    snap.phase === 'paused' || snap.phase === 'moved' ? 0 : undefined
  useEffect(() => {
    if (waiting === undefined) return
    // The service worker counts too while the app is away, so set it again on return.
    const show = () => void navigator.setAppBadge?.(waiting).catch(() => undefined)
    show()
    document.addEventListener('visibilitychange', show)
    return () => document.removeEventListener('visibilitychange', show)
  }, [waiting])

  useEffect(() => {
    let tried = false
    const tap = () => {
      if (tried || controller.notifications() !== 'off' || !controller.getSnapshot().rooms.length) return
      tried = true
      controller.defaultNotifications()
    }
    window.addEventListener('click', tap)
    return () => window.removeEventListener('click', tap)
  }, [controller])

  // A tapped notification reuses this window.
  useEffect(() => {
    const open = (e: MessageEvent) => {
      const roomId: unknown = (e.data as { openRoom?: unknown } | null)?.openRoom
      if (!isRoomId(roomId)) return
      navigate({ name: 'chat', roomId })
      window.dispatchEvent(new CustomEvent('sotto-open', { detail: roomId }))
    }
    navigator.serviceWorker?.addEventListener('message', open)
    return () => navigator.serviceWorker?.removeEventListener('message', open)
  }, [])

  if (unnamed && (invited || snap.rooms.length)) return <NameScreen />
  if (snap.phase === 'paused') return <PausedMove />
  if (snap.phase === 'moved') return <Moved />
  if (snap.phase === 'loading') return <Centered><Spinner size={28} /></Centered>
  if (snap.phase === 'error')
    return (
      <Centered>
        <p className="mb-2 font-semibold">Sotto couldn't start.</p>
        <p className="mb-4 text-sm text-slate-500">{snap.error}</p>
        <Button onClick={() => location.reload()}>Try again</Button>
      </Centered>
    )
  if (snap.phase === 'other-tab' || snap.phase === 'taken-over')
    return (
      <Centered>
        <p className="mb-2 text-lg font-semibold">Sotto is open in another tab</p>
        <p className="mb-5 max-w-xs text-sm text-slate-500 dark:text-slate-400">
          It can only run in one tab at a time, so your messages stay in order.
        </p>
        <Button onClick={() => void controller.takeOver()}>Use here instead</Button>
      </Centered>
    )

  let screen
  const showListBeside = route.name === 'chat' || route.name === 'info' || route.name === 'imported'
  switch (route.name) {
    case 'chat':
      screen = <ChatScreen key={route.roomId} roomId={route.roomId} />
      break
    case 'info':
      screen = <RoomInfoScreen roomId={route.roomId} />
      break
    case 'settings':
      screen = <SettingsScreen />
      break
    case 'import':
      screen = <ImportScreen />
      break
    case 'imported':
      screen = <ImportedScreen key={route.id} id={route.id} />
      break
    case 'solo':
      screen = <SoloScreen key={route.game} game={route.game} />
      break
    default:
      screen = <HomeScreen />
  }

  return (
    <>
      {/* Wide screens: conversation list stays beside the open chat. */}
      <div className="lg:flex">
        {showListBeside && (
          <aside className="hidden w-[380px] shrink-0 border-r border-slate-900/10 lg:block dark:border-white/5">
            <HomeScreen embedded />
          </aside>
        )}
        <div className="min-w-0 flex-1">
          <Suspense fallback={<Centered><Spinner /></Centered>}>{screen}</Suspense>
        </div>
      </div>
      <Relink />
      <UpdateToast />
      {joinError && (
        <Toast onClose={() => setJoinError('')}>{joinError}</Toast>
      )}
    </>
  )
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="h-app flex flex-col items-center justify-center bg-slate-50 p-6 text-center text-slate-900 dark:bg-ink-900 dark:text-white">
      {children}
    </div>
  )
}

function UpdateToast() {
  const [ready, setReady] = useState(false)
  useEffect(() => onUpdateReady(setReady), [])
  if (!ready) return null
  return (
    <Toast onClose={() => setReady(false)}>
      A new version is ready.{' '}
      <button type="button" className="font-semibold underline" onClick={applyUpdate}>
        Reload
      </button>
    </Toast>
  )
}

function Toast({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-50 flex justify-center p-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
      <div className="anim-pop pointer-events-auto flex max-w-md items-center gap-3 rounded-2xl bg-slate-900 px-4 py-3 text-sm text-white shadow-xl dark:bg-white dark:text-slate-900" role="status">
        <span className="flex-1">{children}</span>
        <button type="button" aria-label="Dismiss" onClick={onClose} className="opacity-70 hover:opacity-100">
          ✕
        </button>
      </div>
    </div>
  )
}
