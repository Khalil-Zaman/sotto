import { importedChat, importedChats, saveChat, savePhoto, type ImportedChat } from '../storage/imports'
import { unzip, zipEntries, type ZipEntry } from './unzip'
import { chatName, fileKind, parseWhatsApp, type ImportedMessage, type ParsedChat } from './whatsapp'

const maxText = 100 * 2 ** 20
const maxPhoto = 30 * 2 ** 20

export interface OpenedExport extends ParsedChat {
  file: Blob
  title: string
  /** Photos both mentioned in the chat and included in the file. */
  photos: ZipEntry[]
  /** Which person is using this device, if that's clear. */
  me?: number
  /** An earlier import of the same chat. */
  existing?: ImportedChat
}

const monthFirst = () => new Intl.DateTimeFormat(undefined, { month: 'numeric', day: 'numeric' }).formatToParts().find(p => p.type === 'month' || p.type === 'day')?.type === 'month'
const base = (path: string) => path.split('/').at(-1)!

export async function openExport(file: File, myName = ''): Promise<OpenedExport> {
  const zipped = new Uint8Array(await file.slice(0, 2).arrayBuffer()).join() === '80,75'
  let entries: ZipEntry[] = []
  let text: Blob = file
  let inner = ''
  if (zipped) {
    entries = await zipEntries(file)
    const texts = entries.filter(e => /\.txt$/i.test(e.name) && !e.name.startsWith('__MACOSX'))
    const chat = texts.find(e => base(e.name) === '_chat.txt') ?? texts.find(e => chatName(base(e.name))) ?? texts[0]
    if (!chat) throw Error('There’s no chat in that zip file. Choose the file WhatsApp exported.')
    inner = base(chat.name)
    text = await unzip(file, chat, maxText)
  } else if (file.size > maxText) throw Error('That file is too big to be a chat.')
  const parsed = parseWhatsApp(await text.text(), monthFirst())
  if (!parsed) throw Error('That doesn’t look like a WhatsApp chat. Choose the file WhatsApp exported. If you did, Sotto can’t read exports in your phone’s language yet.')
  const named = chatName(file.name) ?? chatName(inner)
  const wanted = new Set(parsed.messages.flatMap(m => m.file && fileKind(m.file) === 'photo' ? [m.file] : []))
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
  const other = named ? parsed.people.findIndex(p => same(p, named)) : -1
  const mine = parsed.people.findIndex(p => same(p, myName) || same(p, 'You'))
  const me = mine >= 0 ? mine : parsed.people.length === 2 && other >= 0 ? 1 - other : undefined
  const title = named ?? (parsed.people.filter((_, i) => i !== me).slice(0, 3).join(', ') || 'WhatsApp chat')
  const existing = await earlier(title, parsed)
  return {
    ...parsed, file, title, photos: entries.filter(e => wanted.has(base(e.name)) && e.size <= maxPhoto),
    ...(me === undefined ? {} : { me }), ...(existing ? { existing } : {}),
  }
}

const key = (people: string[], m: ImportedMessage) => JSON.stringify([m.ts, people[m.from ?? -1] ?? '', m.text])

/** The same chat has the same name, and the same people or some of the same messages. */
async function earlier(title: string, x: ParsedChat) {
  const keys = new Set(x.messages.filter(m => m.from !== undefined).map(m => key(x.people, m)))
  for (const chat of await importedChats()) {
    if (chat.title !== title) continue
    if ([...chat.people].sort().join('\n') === [...x.people].sort().join('\n')) return chat
    if ((await importedChat(chat.id))?.messages.some(m => keys.has(key(chat.people, m)))) return chat
  }
}

/** Keeps what only the earlier copy has: phones leave the oldest messages out of long exports, and media is optional. */
export function merge(old: ParsedChat, x: ParsedChat): ParsedChat {
  const people = [...x.people, ...old.people.filter(p => !x.people.includes(p))]
  const before = old.messages.map(m => m.from === undefined ? m : { ...m, from: people.indexOf(old.people[m.from]!) })
  const [first, last] = [x.messages[0]!.ts, x.messages.at(-1)!.ts]
  // Android gives no seconds, so the first and last minute may each be only partly in the new file.
  const edge = new Map<string, number>()
  for (const m of x.messages) if (m.ts === first || m.ts === last) edge.set(key(people, m), (edge.get(key(people, m)) ?? 0) + 1)
  const files = new Map<string, ImportedMessage[]>()
  const [head, tail]: [ImportedMessage[], ImportedMessage[]] = [[], []]
  for (const m of before) {
    const slot = m.ts + ' ' + m.from
    if (m.file) files.set(slot, [...files.get(slot) ?? [], m])
    if (m.ts < first) head.push(m)
    else if (m.ts > last) tail.push(m)
    else if ((m.ts === first || m.ts === last) && !m.file && !/omitted>?$/i.test(m.text)) {
      const left = edge.get(key(people, m)) ?? 0
      if (left) edge.set(key(people, m), left - 1)
      else (m.ts === first ? head : tail).push(m)
    }
  }
  const middle = x.messages.map(m => !m.file && /^<?\w+ omitted>?/i.test(m.text) ? files.get(m.ts + ' ' + m.from)?.shift() ?? m : m)
  return { people, messages: [...head, ...middle, ...tail] }
}

/**
 * Saves the chat on this device only, `me` being -1 for someone who never wrote in it.
 * Returns how many photos couldn't be read or didn't fit.
 */
export async function saveExport(x: OpenedExport, me: number, into?: ImportedChat, progress: (done: number) => void = () => undefined) {
  const old = into && await importedChat(into.id)
  const { people, messages } = old ? merge({ people: old.chat.people, messages: old.messages }, x) : x
  const chat: ImportedChat = { id: into?.id ?? crypto.randomUUID(), source: 'whatsapp', title: x.title, people, me, count: messages.length, last: messages.at(-1)! }
  try {
    await saveChat(chat, messages)
  } catch (err) {
    if (full(err)) throw Error('There isn’t enough space on this device.')
    throw err
  }
  // The chat comes first, so nothing is left behind if the app closes part way.
  let lost = 0
  for (const [i, entry] of x.photos.entries()) {
    try {
      const type = /\.png$/i.test(entry.name) ? 'image/png' : /\.webp$/i.test(entry.name) ? 'image/webp' : /\.gif$/i.test(entry.name) ? 'image/gif' : 'image/jpeg'
      await savePhoto(chat.id, base(entry.name), await unzip(x.file, entry, maxPhoto, type))
    } catch (err) {
      if (full(err)) return { chat, lost: lost + x.photos.length - i }
      lost++
    }
    progress(i + 1)
  }
  return { chat, lost }
}
const full = (err: unknown) => err instanceof DOMException && err.name === 'QuotaExceededError'
