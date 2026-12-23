import { Fragment, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { fileKind, type ImportedMessage } from '../../app/whatsapp'
import { deleteImport, importedChat, importedPhoto, type ImportedChat } from '../../storage/imports'
import { formatTime, linkify, sameDay } from '../format'
import { importsChanged, missing, summary } from '../imports'
import { goBack } from '../router'
import { BackIcon, TrashIcon } from '../components/icons'
import { Button, IconButton, Sheet, Spinner, TopBar } from '../components/common'

const page = 120
const day = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })
const shortDay = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
const colors = ['#0f766e', '#b45309', '#7c3aed', '#be123c', '#1d4ed8', '#15803d', '#a21caf', '#c2410c']

export function ImportedScreen({ id }: { id: string }) {
  const [data, setData] = useState<{ chat: ImportedChat; messages: ImportedMessage[] } | null>()
  const [query, setQuery] = useState('')
  const [target, setTarget] = useState<number>()
  const [asking, setAsking] = useState(false)
  useEffect(() => {
    void importedChat(id).then(d => setData(d ?? null), () => setData(null))
  }, [id])
  const words = useDeferredValue(query.trim().toLowerCase())
  const found = useMemo(() => {
    const list: number[] = []
    if (words && data) for (let i = data.messages.length - 1; i >= 0 && list.length < 200; i--)
      if (data.messages[i]!.text.toLowerCase().includes(words)) list.push(i)
    return list
  }, [words, data])
  const remove = async () => {
    await deleteImport(id)
    importsChanged()
    goBack()
  }
  return (
    <div className="h-app flex flex-col bg-slate-100 text-slate-900 dark:bg-ink-900 dark:text-slate-100">
      <TopBar>
        <IconButton label="Back" onClick={() => goBack()}><BackIcon /></IconButton>
        <div className="min-w-0 flex-1 px-1">
          <h1 className="truncate font-semibold">{data?.chat.title ?? 'Imported chat'}</h1>
          <p className="truncate text-xs text-slate-600 dark:text-slate-300">Imported from WhatsApp · only on this device</p>
        </div>
        {data && <IconButton label="Delete imported chat" onClick={() => setAsking(true)}><TrashIcon size={20} /></IconButton>}
      </TopBar>
      {data === undefined ? <div className="grid flex-1 place-items-center"><Spinner /></div> : data === null ? <p className="p-8 text-center">This chat isn’t on this device.</p> : <>
        <div className="border-b border-slate-900/5 bg-white px-3 py-2 dark:border-white/5 dark:bg-ink-800">
          <input type="search" aria-label="Search this chat" placeholder="Search this chat" value={query} onChange={e => setQuery(e.target.value)} autoComplete="off"
            className="mx-auto block min-h-11 w-full max-w-3xl rounded-xl bg-slate-100 px-4 text-base outline-none focus:ring-2 focus:ring-brand-600 dark:bg-ink-700" />
        </div>
        {words ? (
          <main className="pb-safe flex-1 overflow-y-auto">
            <ul className="mx-auto max-w-3xl divide-y divide-slate-900/5 dark:divide-white/5">
              {found.map(i => {
                const m = data.messages[i]!
                return <li key={i}><button type="button" className="block w-full px-4 py-3 text-left" onClick={() => { setTarget(i); setQuery('') }}>
                  <span className="flex justify-between gap-3 text-xs text-slate-600 dark:text-slate-300"><b className="truncate">{who(data.chat, m)}</b><span className="shrink-0">{shortDay.format(m.ts)}</span></span>
                  <span className="line-clamp-2 break-words">{around(m.text, words)}</span>
                </button></li>
              })}
            </ul>
            <p role="status" className="p-4 text-center text-sm text-slate-600 dark:text-slate-300">{!found.length ? 'No messages found.' : found.length === 200 ? 'Showing the latest 200.' : `${found.length} found`}</p>
          </main>
        ) : <Messages key={target ?? 'end'} chat={data.chat} messages={data.messages} target={target} />}
      </>}
      <Sheet open={asking} onClose={() => setAsking(false)} title="Delete this imported chat?">
        <p className="mb-4">It’s removed from Sotto on this device. Your WhatsApp chat isn’t touched.</p>
        <Button variant="danger" className="w-full" onClick={() => void remove()}>Delete</Button>
      </Sheet>
    </div>
  )
}

const who = (chat: ImportedChat, m: ImportedMessage) => m.from === undefined ? '' : m.from === chat.me ? 'You' : chat.people[m.from] ?? 'Someone'
/** Start long messages near the match. */
function around(text: string, words: string) {
  const at = text.toLowerCase().indexOf(words)
  return at > 60 ? '…' + text.slice(at - 40) : text
}

/** Draws a slice of the chat and adds more at either end while scrolling. */
function Messages({ chat, messages, target }: { chat: ImportedChat; messages: ImportedMessage[]; target?: number }) {
  const box = useRef<HTMLDivElement>(null)
  const top = useRef<HTMLDivElement>(null)
  const bottom = useRef<HTMLDivElement>(null)
  const [from, setFrom] = useState(() => Math.max(0, (target ?? messages.length) - (target === undefined ? page : page / 2)))
  const [to, setTo] = useState(() => target === undefined ? messages.length : Math.min(messages.length, target + page / 2))
  const height = useRef(0)
  // Keep the same messages in view when older ones are added above.
  useLayoutEffect(() => {
    const el = box.current!
    if (height.current) el.scrollTop += el.scrollHeight - height.current
    else if (target === undefined) el.scrollTop = el.scrollHeight
    else el.querySelector(`[data-index="${target}"]`)?.scrollIntoView({ block: 'center' })
    height.current = el.scrollHeight
  }, [from, target])
  useEffect(() => {
    const watch = new IntersectionObserver(seen => seen.forEach(s => {
      if (!s.isIntersecting) return
      height.current = box.current!.scrollHeight
      if (s.target === top.current) setFrom(n => Math.max(0, n - page))
      else setTo(n => Math.min(messages.length, n + page))
    }), { root: box.current, rootMargin: '600px 0px' })
    watch.observe(top.current!)
    watch.observe(bottom.current!)
    return () => watch.disconnect()
  }, [from, to, messages.length])
  const group = chat.people.length > 2 || chat.me < 0
  return (
    <main ref={box} aria-label="Messages" className="pl-safe pr-safe pb-safe flex-1 overflow-y-auto [overflow-anchor:none]">
      <div className="mx-auto max-w-3xl px-3 py-3">
        <div ref={top} className="h-px" />
        {messages.slice(from, to).map((m, n) => {
          const i = from + n
          const prev = messages[i - 1]
          const newDay = !prev || !sameDay(prev.ts, m.ts)
          const mine = m.from === chat.me
          return <Fragment key={i}>
            {newDay && <Note>{day.format(m.ts)}</Note>}
            {m.from === undefined ? <Note>{m.text}</Note> : (
              <div data-index={i} data-testid="imported" className={`mb-1 flex ${mine ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] rounded-2xl px-3 pt-1.5 pb-1 shadow-sm sm:max-w-[70%] ${mine ? 'bg-brand-100 dark:bg-brand-800' : 'bg-white dark:bg-ink-700'} ${i === target ? 'ring-2 ring-amber-500' : ''}`}>
                  {group && !mine && (newDay || prev?.from !== m.from) && <span className="block text-[13px] font-semibold dark:brightness-[2]" style={{ color: colors[m.from % colors.length] }}>{who(chat, m)}</span>}
                  <Content chat={chat} m={m} />
                  <span className="mt-0.5 block text-right text-[11px] text-slate-600 dark:text-slate-300">{formatTime(m.ts)}</span>
                </div>
              </div>
            )}
          </Fragment>
        })}
        <div ref={bottom} className="h-px" />
      </div>
    </main>
  )
}

function Note({ children }: { children: string }) {
  return <div className="my-3 flex justify-center"><span className="max-w-[90%] rounded-lg bg-white/90 px-3 py-1 text-center text-xs font-medium whitespace-pre-wrap text-slate-600 shadow-sm dark:bg-ink-700 dark:text-slate-300">{children}</span></div>
}

function Content({ chat, m }: { chat: ImportedChat; m: ImportedMessage }) {
  const left = missing(m)
  return <>
    {m.file && fileKind(m.file) === 'photo' ? <Photo id={chat.id} name={m.file} alt={'Photo from ' + who(chat, m)} /> : left && <Left>{left}</Left>}
    {m.text && (m.file || !left) && <span className="text-[15.5px] leading-snug break-words whitespace-pre-wrap">
      {linkify(m.text).map((part, i) => part.href ? <a key={i} href={part.href} target="_blank" rel="noopener noreferrer nofollow" className="text-brand-700 underline dark:text-brand-100">{part.text}</a> : part.text)}
    </span>}
  </>
}
const Left = ({ children }: { children: string }) => <span className="block text-[15px] text-slate-600 italic dark:text-slate-300">{children} · not imported</span>

function Photo({ id, name, alt }: { id: string; name: string; alt: string }) {
  const [url, setUrl] = useState<string | null>()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let made: string | undefined
    let live = true
    void importedPhoto(id, name).then(blob => {
      if (live) setUrl(blob ? made = URL.createObjectURL(blob) : null)
    }, () => { if (live) setUrl(null) })
    return () => { live = false; if (made) URL.revokeObjectURL(made) }
  }, [id, name])
  if (url === null) return <Left>{summary({ ts: 0, text: '', file: name })}</Left>
  return <>
    <button type="button" aria-label={alt} onClick={() => setOpen(true)} className="my-1 block h-56 w-56 max-w-full overflow-hidden rounded-xl bg-slate-900/10">
      {url && <img src={url} alt="" className="h-full w-full object-cover" onError={() => setUrl(null)} />}
    </button>
    <Sheet full open={open} onClose={() => setOpen(false)} title="Photo">{url && <img src={url} alt={alt} className="mx-auto max-h-[calc(100dvh-7rem)] max-w-full object-contain" />}</Sheet>
  </>
}
