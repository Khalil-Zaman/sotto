import { useState } from 'react'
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
      {failed && <p role="alert" className="pb-3 text-sm text-red-600">Couldn’t change notifications. Try again.</p>}
    </Section>
  )
}

const KEY = 'sotto.notifications-asked'

/** Offered once there is a chat to hear about, until answered. */
export function NotificationPrompt() {
  const { state, busy, failed, set } = useNotifications()
  const [asked, setAsked] = useState(() => !!localStorage.getItem(KEY))
  if (asked || (state !== 'off' && state !== 'install')) return null
  const dismiss = () => {
    localStorage.setItem(KEY, '1')
    setAsked(true)
  }
  return (
    <div className="m-3 rounded-2xl bg-white p-4 text-sm text-slate-700 shadow-sm dark:bg-ink-800 dark:text-slate-200">
      <p>{failed ? 'Couldn’t turn on notifications. Try again.' : state === 'install' ? install : 'Get a notification when someone messages you.'}</p>
      <div className="mt-3 flex gap-2">
        {state === 'off' && <Button disabled={busy} onClick={() => set(true)}>{busy ? 'Turning on…' : 'Turn on'}</Button>}
        <Button variant="secondary" onClick={dismiss}>{state === 'install' ? 'OK' : 'Not now'}</Button>
      </div>
    </div>
  )
}
