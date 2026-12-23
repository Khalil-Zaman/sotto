/**
 * Reads the text file from WhatsApp's "Export chat". The layout depends on the
 * phone and its language, and the text proves nothing about who wrote it.
 */
export interface ImportedMessage {
  ts: number
  /** Index into people. Missing for notices such as "Sara joined". */
  from?: number
  text: string
  /** Name of an attachment in the export. */
  file?: string
}
export interface ParsedChat {
  people: string[]
  messages: ImportedMessage[]
}

const half = 'a\\.?\\s?m\\.?|p\\.?\\s?m\\.?|ص|م'
const time = String.raw`(上午|下午|오전|오후)?\s?(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?(?:\s?(${half}))?`
const day = String.raw`(\d{1,4})[./-]\s?(\d{1,2})[./-]\s?(\d{2,4})\.?`
// iPhone: [22/12/2026, 21:04:11] Sara: Hi     Android: 22/12/2026, 21:04 - Sara: Hi
const iphone = new RegExp(String.raw`^\u200e?\[${day}(?:,|،| à)?\s?${time}\]\s(.*)$`, 'i')
const android = new RegExp(String.raw`^\u200e?${day}(?:,|،| à)?\s?${time}\s[-–]\s(.*)$`, 'i')
/** Direction marks. U+200E stays until the end: WhatsApp puts it before text it wrote itself. */
const marks = /[\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g
const own = '\u200e'
const strip = (s: string) => s.replaceAll(own, '')
/** Android notices that can hold a colon, which would otherwise look like a name. */
const notice = /^.+ (?:changed the (?:subject|group name|group description)|changed this group|created group|created community)\b/i
const edited = /<(?:This message was edited|Diese Nachricht wurde bearbeitet|Se editó este mensaje\.?)>$/i
const iosFile = /<[^<>:]{1,30}:\s?([^<>/\\]{1,200}\.\w{2,5})>/
const androidFile = /^(\u200e?)([^/\\]{1,200}\.\w{2,5}) \(([^()]{3,40})\)$/
const attached = /^(?:file attached|archivo adjunto|fichier joint|Datei angehängt|file allegato|arquivo anexado|ficheiro anexado|bestand bijgevoegd)$/i
const whatsAppFile = /^(?:IMG|VID|PTT|AUD|STK|DOC)-\d{8}-WA\d+/
/** Written by WhatsApp in a person's place, so still theirs. */
const theirs = /omitted$|deleted|^<|^(?:poll|location|contact|missed|voice call|video call|view once)/i

type Order = 'dmy' | 'mdy' | 'ymd'
interface Raw { a: number; b: number; c: number; h: number; min: number; s: number; text: string; line: string }

/** Undefined when these numbers aren't a date in this order. */
function stamp({ a, b, c, h, min, s }: Raw, order: Order) {
  const [y, m, d] = order === 'ymd' ? [a, b, c] : order === 'dmy' ? [c, b, a] : [c, a, b]
  if (m < 1 || m > 12 || d < 1 || d > 31 || h > 23 || min > 59) return
  return new Date(y < 100 ? 2000 + y : y, m - 1, d, h, min, s).getTime()
}

/** Exports don't say whether 3/4 is 3 April or March 4. Take the reading that keeps the chat in time order. */
function dateOrder(raw: Raw[], monthFirst: boolean): Order {
  if (raw[0]!.a > 31) return 'ymd'
  const faults = (order: Order) => {
    let n = 0
    let before = -Infinity
    for (const r of raw) {
      const ts = stamp(r, order)
      if (ts === undefined) n++
      else {
        if (ts < before - 86400_000) n++
        before = ts
      }
    }
    return n
  }
  const [dmy, mdy] = [faults('dmy'), faults('mdy')]
  return dmy === mdy ? monthFirst ? 'mdy' : 'dmy' : dmy < mdy ? 'dmy' : 'mdy'
}

/** Arabic, Persian and Hindi digits, only for reading the date and time. */
const digits = (line: string) => /^\S{0,3}[\u0660-\u0669\u06f0-\u06f9\u0966-\u096f]/.test(line)
  ? line.replace(/^.{0,40}?(?: [-–] |\] )/, s => s.replace(/[\u0660-\u0669\u06f0-\u06f9\u0966-\u096f]/g, d => String((d.charCodeAt(0) & 0xf) - (d >= '\u0966' && d <= '\u096f' ? 6 : 0)))) : line

export function parseWhatsApp(input: string, monthFirst = false): ParsedChat | undefined {
  const raw: Raw[] = []
  // Every line of one export looks the same, so anything else is part of a message.
  let layout: { pattern: RegExp; shape: string } | undefined
  for (const full of input.split(/\r?\n/)) {
    const line = full.replace(marks, '')
    const head = digits(line.replace(/[\u00a0\u202f]/g, ' '))
    const m = layout ? layout.pattern.exec(head) : iphone.exec(head) ?? android.exec(head)
    const early = m?.[4]
    const late = m?.[8]
    const shape = m ? [!!m[7], !!early, !!late].join() : ''
    if (!m || (layout && layout.shape !== shape)) {
      const last = raw.at(-1)
      if (last) last.text += '\n' + line
      continue
    }
    layout ??= { pattern: /^\u200e?\[/.test(head) ? iphone : android, shape }
    const afternoon = /下午|오후/.test(early ?? '') || /^p|م/i.test(late ?? '')
    const h = Number(m[5])
    raw.push({ a: Number(m[1]), b: Number(m[2]), c: Number(m[3]), h: early || late ? h % 12 + (afternoon ? 12 : 0) : h, min: Number(m[6]), s: Number(m[7] ?? 0), text: m[9]!, line })
  }
  if (!raw.length) return
  const order = dateOrder(raw, monthFirst)
  const people: string[] = []
  const known = new Map<string, number>()
  const messages: (ImportedMessage & { own?: boolean })[] = []
  for (const r of raw) {
    const ts = stamp(r, order)
    const last = messages.at(-1)
    if (ts === undefined) {
      if (last) last.text += '\n' + strip(r.line + r.text.slice(r.text.split('\n')[0]!.length))
      continue
    }
    const said = /^([^\n]{1,80}?):(?: |$|(?=\n))/.exec(r.text)
    const name = strip(said?.[1] ?? '').trim()
    if (!said || !name || (!known.has(name) && notice.test(name))) {
      messages.push({ ts, text: strip(r.text).trim() })
      continue
    }
    let text = r.text.slice(said[0].length).trim()
    const byWhatsApp = text.startsWith(own)
    // iPhones put this one in the name of the group or person.
    if (/^\u200e?Messages and calls are end-to-end encrypted/.test(text)) {
      messages.push({ ts, text: strip(text) })
      continue
    }
    let from = known.get(name)
    if (from === undefined) {
      known.set(name, from = people.length)
      people.push(name)
    }
    if (text.endsWith('>')) text = text.replace(edited, '').trim()
    const [first = '', ...rest] = text.split('\n')
    const ios = byWhatsApp ? iosFile.exec(text) : null
    const joined = androidFile.exec(first)
    const file = ios?.[1] ?? (joined && (joined[1] || attached.test(joined[3]!) || whatsAppFile.test(joined[2]!)) ? joined[2] : undefined)
    if (file) text = ios ? text.replace(ios[0], '') : rest.join('\n')
    text = strip(text).trim()
    messages.push({ ts, from, text, ...(file ? { file } : {}), ...(byWhatsApp && !file && !theirs.test(text) ? { own: true } : {}) })
  }
  // iPhones write notices as if the group had said them. Someone who only ever "says" those isn't a person.
  const real = new Set(messages.filter(m => m.from !== undefined && !m.own).map(m => m.from!))
  const place = new Map([...real].sort((a, b) => a - b).map((from, i) => [from, i]))
  if (!real.size) return
  return {
    people: people.filter((_, i) => real.has(i)),
    messages: messages.map(({ own: _own, from, ...m }) => from !== undefined && place.has(from) ? { ts: m.ts, from: place.get(from)!, text: m.text, ...(m.file ? { file: m.file } : {}) } : m),
  }
}

/** "WhatsApp Chat with Sara.txt" and "WhatsApp Chat - Sara.zip" both name the chat. */
export function chatName(fileName: string) {
  return /^WhatsApp Chat (?:with|-) (.+?)(?: ?\(\d+\))?\.(?:txt|zip)$/i.exec(strip(fileName.replace(marks, '')))?.[1]?.trim()
}

export type FileKind = 'photo' | 'video' | 'voice' | 'file'
export const fileKind = (name: string): FileKind =>
  /\.(jpe?g|png|webp|gif)$/i.test(name) ? 'photo' : /\.(mp4|mov|3gp|webm|mkv)$/i.test(name) ? 'video' :
    /\.(opus|m4a|mp3|ogg|aac|amr|wav)$/i.test(name) ? 'voice' : 'file'
