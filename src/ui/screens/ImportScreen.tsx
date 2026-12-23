import { useEffect, useRef, useState } from 'react'
import { openExport, saveExport, type OpenedExport } from '../../app/importChat'
import { isInstalled, isIOS } from '../../pwa/platform'
import { takeShared, type ImportedChat } from '../../storage/imports'
import { useController, useSnapshot } from '../context'
import { importsChanged, summary } from '../imports'
import { goBack, navigate } from '../router'
import { BackIcon } from '../components/icons'
import { Button, IconButton, Spinner, TopBar } from '../components/common'

const date = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric' })

export function ImportScreen() {
  const controller = useController()
  const myName = useSnapshot().self?.profile.name ?? ''
  const [chat, setChat] = useState<OpenedExport>()
  const [me, setMe] = useState<number>()
  const [shared, setShared] = useState(false)
  const [partly, setPartly] = useState<{ id: string; lost: number }>()
  const here = useRef(true)
  useEffect(() => { here.current = true; return () => { here.current = false } }, [])
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const open = async (file: File) => {
    setError('')
    setBusy('Reading the chat…')
    try {
      const opened = await openExport(file, myName)
      setChat(opened)
      setMe(opened.me)
    } catch (err) { setError(err instanceof Error ? err.message : 'Couldn’t read that file.') }
    setBusy('')
  }
  // Shared straight from WhatsApp on Android.
  useEffect(() => {
    void takeShared().then(file => { if (file) { setShared(true); void open(file) } }, () => undefined)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (into: ImportedChat | null | undefined = chat?.existing) => {
    if (!chat || me === undefined) return
    setError('')
    setBusy('Saving…')
    try {
      const { chat: saved, lost } = await saveExport(chat, me, into ?? undefined, n => setBusy(`Saving photo ${n} of ${chat.photos.length}…`))
      void controller.requestPersistence()
      importsChanged()
      if (!here.current) return
      if (!lost) return navigate({ name: 'imported', id: saved.id }, { replace: true })
      setPartly({ id: saved.id, lost })
      setBusy('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t save the chat.')
      setBusy('')
    }
  }
  const ios = isIOS()
  const last = chat?.messages.findLast(m => m.from !== undefined)
  return (
    <div className="h-app flex flex-col bg-slate-50 text-slate-900 dark:bg-ink-900 dark:text-slate-100">
      <TopBar>
        <IconButton label="Back" onClick={() => goBack()}><BackIcon /></IconButton>
        <h1 className="flex-1 truncate px-1 text-lg font-semibold">Import from WhatsApp</h1>
      </TopBar>
      <main className="pl-safe pr-safe pb-safe flex-1 overflow-y-auto">
        <div className="mx-auto max-w-md space-y-5 px-4 py-5">
          {busy ? <p role="status" className="flex items-center justify-center gap-3 py-16"><Spinner /> {busy}</p> : partly ? <>
            <p role="status" className="text-lg">The chat is imported, but {partly.lost === 1 ? '1 photo' : partly.lost + ' photos'} couldn’t be saved. There may not be enough space, or the file may be damaged.</p>
            <Button className="min-h-12 w-full" onClick={() => navigate({ name: 'imported', id: partly.id }, { replace: true })}>Open the chat</Button>
          </> : chat ? <>
            {shared && <p className="text-sm text-slate-600 dark:text-slate-300">Shared from another app. Only import it if you just exported it yourself.</p>}
            <div className="rounded-2xl bg-white p-4 shadow-sm dark:bg-ink-800">
              <h2 className="truncate text-xl font-bold">{chat.title}</h2>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                {chat.messages.length.toLocaleString()} messages{chat.photos.length > 0 && ` · ${chat.photos.length.toLocaleString()} photo${chat.photos.length === 1 ? '' : 's'}`}
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-300">{date.format(chat.messages[0]!.ts)} to {date.format(chat.messages.at(-1)!.ts)}</p>
              {last && <p className="mt-2 line-clamp-2 border-t border-slate-900/5 pt-2 text-sm dark:border-white/10"><b>{chat.people[last.from!]}:</b> {summary(last)}</p>}
            </div>
            <div role="radiogroup" aria-label="Which one is you?">
              <h2 className="mb-2 text-lg font-bold">Which one is you?</h2>
              <div className="grid max-h-80 gap-2 overflow-y-auto">
                {chat.people.map((name, i) => (
                  <button key={name} type="button" role="radio" aria-checked={me === i} onClick={() => setMe(i)}
                    className="min-h-12 truncate rounded-xl bg-white px-4 text-left font-semibold shadow-sm aria-checked:bg-brand-700 aria-checked:text-white dark:bg-ink-800 dark:aria-checked:bg-brand-600">{name}</button>
                ))}
                <button type="button" role="radio" aria-checked={me === -1} onClick={() => setMe(-1)}
                  className="min-h-12 rounded-xl px-4 text-left font-medium aria-checked:bg-brand-700 aria-checked:text-white dark:aria-checked:bg-brand-600">I’m not in this list</button>
              </div>
            </div>
            {chat.existing && <p className="text-sm">You imported this chat before. You can add the new messages to it.</p>}
            <Button className="min-h-12 w-full" disabled={me === undefined} onClick={() => void save()}>{chat.existing ? 'Add to the earlier chat' : 'Import chat'}</Button>
            {chat.existing && <Button variant="secondary" className="min-h-12 w-full" disabled={me === undefined} onClick={() => void save(null)}>Import separately</Button>}
            <Button variant="ghost" className="w-full" onClick={() => { setChat(undefined); setShared(false) }}>Choose another file</Button>
          </> : <>
            {ios && !isInstalled() && <p className="rounded-2xl bg-amber-100 p-4 text-sm text-amber-950">Add Sotto to your Home Screen first, then import there. Chats imported in Safari don’t move across.</p>}
            <ol className="list-decimal space-y-3 pl-5 text-[15px] leading-relaxed">
              <li>In WhatsApp, open the chat.</li>
              {ios ? <>
                <li>Tap the name at the top, scroll down and tap <b>Export Chat</b>.</li>
                <li>Tap <b>Save to Files</b>, then come back here and choose it.</li>
              </> : <>
                <li>Tap <b>⋮</b>, then <b>More</b>, then <b>Export chat</b>.</li>
                <li>{isInstalled() ? <>Pick <b>Sotto</b> from the list. If it’s not there, save the file to Drive and choose it below.</> : <>Save the file, for example to Drive, then choose it below.</>}</li>
              </>}
            </ol>
            <label className="flex min-h-12 w-full cursor-pointer items-center justify-center rounded-xl bg-brand-700 px-4 font-semibold text-white focus-within:ring-2 focus-within:ring-brand-500 focus-within:ring-offset-2 dark:bg-brand-600">
              Choose the file
              <input type="file" className="sr-only" onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void open(file) }} />
            </label>
            <p className="text-sm text-slate-600 dark:text-slate-300">The chat stays on this device. Nobody is sent anything. Photos come too if you include media. Videos and voice notes don’t yet.</p>
          </>}
          {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
        </div>
      </main>
    </div>
  )
}
