import { useCallback, useEffect, useState } from 'react'
import { useController, useSnapshot } from '../context'
import { Button, Sheet } from './common'
import { formatBytes } from '../format'

const problem = (e: unknown) => e instanceof Error ? e.message : 'Transfer failed. Please try again.'

export function MoveChats() {
  const controller = useController()
  const snap = useSnapshot()
  const sending = snap.rooms.length > 0
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState('')
  const [file, setFile] = useState<File>()
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const close = useCallback(() => { if (!busy) setOpen(false) }, [busy])
  const begin = async () => {
    setOpen(true)
    setCopied(false)
    setError('')
    setFile(undefined)
    setCode('')
    if (!sending && snap.storage.durable) {
      try { setCode(await controller.pairingCode()) }
      catch (e) { setError(problem(e)) }
    }
  }
  const transfer = async () => {
    setBusy(true)
    setError('')
    try {
      if (sending) await controller.pauseForMove(code.trim())
      else if (file) await controller.receiveChats(file)
    } catch (e) { setBusy(false); setError(problem(e)) }
  }
  return <>
    <Button className="w-full" variant="secondary" onClick={() => void begin()}>
      {sending ? 'Move chats to installed app' : 'Bring chats from browser'}
    </Button>
    <Sheet open={open} onClose={close} title={sending ? 'Move your chats' : 'Bring chats from browser'}>
      <div className="space-y-4 py-3 text-left text-sm text-slate-700 dark:text-slate-200">
        {!snap.storage.durable ? <p>Local storage is unavailable. Open Sotto outside private browsing to transfer chats.</p> : sending ? <>
          <p>Open the installed app first. If your chats are there, no move is needed. Otherwise tap <b>Bring chats from browser</b> and copy the code.</p>
          <label className="block font-semibold">Pairing code
            <input className="room-input mt-2" value={code} onChange={e => setCode(e.target.value)} maxLength={140}
              spellCheck={false} autoCapitalize="none" autoComplete="off" placeholder="Paste from your installed app" />
          </label>
          <p>Use only a code from your own app. Never send a transfer file to anyone. It contains your identity, chat keys, messages and private media.</p>
          <p>Moving pauses all {snap.rooms.length === 1 ? 'chats' : snap.rooms.length + ' chats'} in this browser, including after a reload. You’ll save a file for the installed app next.</p>
          <Button className="w-full" disabled={busy || !code.trim()} onClick={() => void transfer()}>Pause browser and prepare file</Button>
        </> : <>
          <p>Keep the same identity, chats and game seats. Only do this in your empty installed app.</p>
          <p><b>1.</b> Copy this code. In the browser where you chatted, go to <b>Settings → Advanced → Move chats to installed app</b> and paste it.</p>
          {code && <div className="rounded-xl bg-slate-100 p-3 dark:bg-ink-700">
            <code className="block select-all break-all text-xs" data-testid="pairing-code">{code}</code>
            <Button className="mt-3 w-full" onClick={async () => {
              try { await navigator.clipboard.writeText(code); setCopied(true); setError('') }
              catch { setError('Select the code above and copy it manually.') }
            }}>{copied ? 'Copied' : 'Copy pairing code'}</Button>
          </div>}
          <p><b>2.</b> Save the encrypted file from your browser to Files or Downloads. Return here and choose it within 30 minutes.</p>
          <input type="file" aria-label="Transfer file" className="block w-full text-sm file:mr-2 file:rounded-lg file:bg-brand-800 file:p-3 file:text-white"
            disabled={busy || !code} onChange={e => { setFile(e.target.files?.[0]); setError('') }} />
          <p>Only open your own file. This replaces this empty profile and resumes your previous offline delivery settings.</p>
          <Button className="w-full" disabled={!file || busy} onClick={() => void transfer()}>{busy ? 'Verifying chats…' : 'Import chats'}</Button>
        </>}
        {error && <p role="alert" className="text-rose-600 dark:text-rose-300">{error}</p>}
      </div>
    </Sheet>
  </>
}

export function PausedMove() {
  const controller = useController()
  const [file, setFile] = useState<{ url: string; size: number }>()
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    let url: string | undefined
    setFile(undefined)
    setError('')
    void controller.moveFile().then(blob => {
      if (!live) return
      url = URL.createObjectURL(blob)
      setFile({ url, size: blob.size })
    }).catch(e => { if (live) setError(problem(e)) })
    return () => { live = false; if (url) URL.revokeObjectURL(url) }
  }, [controller, attempt])

  return <main className="h-app overflow-y-auto bg-slate-50 px-5 py-14 text-slate-800 dark:bg-ink-900 dark:text-white">
    <div className="mx-auto max-w-sm space-y-5">
      <h1 className="text-2xl font-bold">Browser chats paused</h1>
      <p>Already moved? Keep using the installed app. Leave this browser paused to prevent conflicting messages.</p>
      {file ? <a download="sotto-chats.sotto" href={file.url}
        className="block rounded-xl bg-brand-700 px-3 py-3 text-center font-semibold text-white">
        Save encrypted file · {formatBytes(file.size)}
      </a> : !error && <p role="status">Preparing your file…</p>}
      {error && <p role="alert">{error}</p>}
      <p>Save to Files or Downloads. In the installed app tap <b>Bring chats from browser</b>, choose the file and import it within 30 minutes. Delete the file once your chats appear.</p>
      <button className="font-semibold text-brand-700 dark:text-brand-100" onClick={() => setAttempt(n => n + 1)}>Prepare fresh file</button>
      <div className="space-y-3 border-t border-slate-400/30 pt-4">
        {confirm ? <>
          <p>Resume only if you haven’t imported the file. Delete any saved files first. Using both copies can lose messages.</p>
          <Button variant="danger" onClick={() => void controller.cancelMove().catch(e => setError(problem(e)))}>I haven’t imported · Resume browser</Button>
          <Button variant="ghost" onClick={() => setConfirm(false)}>Stay paused</Button>
        </> : <Button variant="secondary" onClick={() => setConfirm(true)}>Cancel unfinished move</Button>}
      </div>
    </div>
  </main>
}
