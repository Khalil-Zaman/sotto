import { useState } from 'react'
import { useController } from '../context'
import { isInstalled, isIOS } from '../../pwa/platform'
import { Button } from './common'

/** This copy stepped aside because the same person is active somewhere else. */
export function Moved() {
  const controller = useController()
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const inApp = isIOS() && !isInstalled()
  const invite = location.hash.startsWith('#join=')
  return (
    <main className="h-app flex flex-col items-center justify-center bg-slate-50 p-6 text-center text-slate-900 dark:bg-ink-900 dark:text-white">
      <h1 className="mb-2 text-xl font-bold">{inApp ? 'Sotto is on your Home Screen' : 'You’re using Sotto somewhere else'}</h1>
      <p className="mb-6 max-w-xs text-sm text-slate-600 dark:text-slate-300">
        {inApp ? 'Open it from there. Your name and chats are in the app.' : 'Your chats are active in another app or browser.'}
      </p>
      {invite && <>
        <p className="mb-3 max-w-xs text-sm">To join this invite, copy it, open the app and tap <b>New room</b>.</p>
        <Button className="mb-3" onClick={() => void navigator.clipboard.writeText(location.href).then(() => setCopied(true))}>
          {copied ? 'Copied' : 'Copy invite'}
        </Button>
      </>}
      <Button variant="secondary" disabled={busy} onClick={() => { setBusy(true); void controller.takeBack().catch(() => setBusy(false)) }}>
        Use it here instead
      </Button>
    </main>
  )
}
