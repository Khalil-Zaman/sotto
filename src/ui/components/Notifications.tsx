import { useState } from 'react'
import { notificationsLater, notificationsLost } from '../../app/controller'
import { useController, useSnapshot } from '../context'
import { Button, Section, Toggle } from './common'

function useNotifications() {
  useSnapshot()
  const controller = useController()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const set = (on: boolean) => {
    if (busy) return
    setBusy(true)
    setFailed(false)
    void (on ? controller.enableNotifications() : controller.disableNotifications())
      .catch(() => setFailed(true)).finally(() => setBusy(false))
  }
  return { state: controller.notifications(), busy, failed, set }
}

const install = 'On iPhone, add Sotto to your Home Screen and open it from there to get notifications.'

export function NotificationSettings() {
  const { state, busy, failed, set } = useNotifications()
  if (!state) return null
  return (
    <Section title="Notifications">
      {state === 'install' || state === 'blocked' ? (
        <p className="py-3 text-sm text-slate-600 dark:text-slate-300">
          {state === 'install' ? install : 'Blocked. Allow notifications for Sotto in your browser or phone settings.'}
        </p>
      ) : (
        <Toggle label="New messages" checked={state === 'on'} onChange={set}
          description={busy ? 'Setting up. This can take a few seconds…' : 'Buzz when a message arrives and Sotto is closed. Needs offline delivery.'} />
      )}
      {state === 'on' && <TestNotification />}
      {failed && <p role="alert" className="pb-3 text-sm text-red-600">Couldn’t change notifications. Try again.</p>}
    </Section>
  )
}

function Lost({ done }: { done: () => void }) {
  const browser = /SamsungBrowser/.test(navigator.userAgent) ? 'Samsung Internet' : 'Chrome'
  return (
    <div role="status" className="m-3 rounded-2xl bg-white p-4 text-sm text-slate-700 shadow-sm dark:bg-ink-800 dark:text-slate-200">
      <p className="mb-1 text-base font-semibold text-slate-900 dark:text-white">You may have missed notifications</p>
      <p>Your phone switched Sotto’s off. They’re back on now, but it can happen again while {browser}’s own notifications are off. To stop it, open your phone’s Settings, then Apps, {browser}, Notifications, and allow them.</p>
      <Button className="mt-3" variant="secondary" onClick={done}>OK</Button>
    </div>
  )
}

/** Offered while they're off and there is a chat to hear about. */
export function NotificationPrompt({ compact }: { compact?: boolean }) {
  const { state, busy, failed, set } = useNotifications()
  const [asked, setAsked] = useState(notificationsLater.get)
  const [, seen] = useState(false)
  if (state === 'on' && notificationsLost.get()) return compact ? null : <Lost done={() => { notificationsLost.clear(); seen(true) }} />
  if (asked || (state !== 'off' && state !== 'install')) return null
  const dismiss = () => {
    notificationsLater.set()
    setAsked(true)
  }
  if (compact) return (
    <div role="group" aria-label="Notifications" className="flex items-center gap-2 border-b border-slate-900/5 bg-amber-50 py-1 pr-1 pl-4 text-sm text-amber-900 dark:border-white/5 dark:bg-ink-700 dark:text-amber-100">
      <span className="min-w-0 flex-1">{failed ? 'Couldn’t turn on. Try again.' : state === 'install' ? 'For notifications, add Sotto to your Home Screen.' : 'Notifications are off'}</span>
      {state === 'off' && <button type="button" className="min-h-10 px-2 font-semibold underline" disabled={busy} onClick={() => set(true)}>{busy ? 'Turning on…' : 'Turn on'}</button>}
      <button type="button" aria-label="Not now" className="min-h-10 min-w-10 font-semibold" onClick={dismiss}>✕</button>
    </div>
  )
  return (
    <div className="m-3 rounded-2xl bg-white p-4 text-sm text-slate-700 shadow-sm dark:bg-ink-800 dark:text-slate-200">
      <p className="mb-1 text-base font-semibold text-slate-900 dark:text-white">Notifications are off</p>
      <p>{failed ? 'Couldn’t reach your phone’s notification service. Check your connection and try again.' : state === 'install' ? install : 'You won’t know about new messages when Sotto is closed.'}</p>
      <div className="mt-3 flex gap-2">
        {state === 'off' && <Button disabled={busy} onClick={() => set(true)}>{busy ? 'Turning on…' : 'Turn on'}</Button>}
        <Button variant="secondary" onClick={dismiss}>{state === 'install' ? 'OK' : 'Not now'}</Button>
      </div>
    </div>
  )
}

const results = {
  sent: 'Sent. It should appear within a few seconds. If it doesn’t, check that your phone allows notifications for Sotto and isn’t in a Focus mode.',
  refused: 'The notification service refused it. Turn New messages off and on again.',
  failed: 'Couldn’t reach the notification service. Check your connection and try again.',
}

function TestNotification() {
  const controller = useController()
  const [state, setState] = useState<'sending' | keyof typeof results>()
  return (
    <div className="pb-3 text-sm text-slate-600 dark:text-slate-300">
      <Button variant="secondary" className="w-full" disabled={state === 'sending'} onClick={() => {
        setState('sending')
        void controller.testNotification().then(setState, () => setState('failed'))
      }}>{state === 'sending' ? 'Sending…' : 'Send me a test'}</Button>
      {state && state !== 'sending' && <p role="status" className="mt-2">{results[state]}</p>}
    </div>
  )
}
