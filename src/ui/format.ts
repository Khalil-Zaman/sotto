const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' })
const date = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' })
const longDay = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' })

const startOfDay = (t: number) => {
  const d = new Date(t)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export const formatTime = (t: number) => time.format(t)

/** Conversation-list style: time today, weekday this week, else date. */
export function formatListTime(t: number, now = Date.now()) {
  const days = Math.round((startOfDay(now) - startOfDay(t)) / 86_400_000)
  if (days <= 0) return time.format(t)
  if (days === 1) return 'Yesterday'
  if (days < 7) return weekday.format(t)
  return date.format(t)
}

export function formatDayHeader(t: number, now = Date.now()) {
  const days = Math.round((startOfDay(now) - startOfDay(t)) / 86_400_000)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return longDay.format(t)
}

export const sameDay = (a: number, b: number) => startOfDay(a) === startOfDay(b)

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / 1024 ** 2).toFixed(1)} MB`
}

/** Split text into plain and http(s) link parts. Rendered as text nodes, never HTML. */
export function linkify(text: string): Array<{ text: string; href?: string }> {
  const out: Array<{ text: string; href?: string }> = []
  const re = /\bhttps?:\/\/[^\s<>"']+/gi
  let last = 0
  for (const m of text.matchAll(re)) {
    let url = m[0].replace(/[.,!?;:)\]]+$/, '')
    const idx = m.index ?? 0
    if (idx > last) out.push({ text: text.slice(last, idx) })
    try {
      const u = new URL(url)
      if (u.protocol === 'http:' || u.protocol === 'https:') out.push({ text: url, href: u.href })
      else out.push({ text: url })
    } catch {
      out.push({ text: url })
    }
    last = idx + url.length
    url = ''
  }
  if (last < text.length) out.push({ text: text.slice(last) })
  return out
}
