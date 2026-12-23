import { useEffect, useMemo, useState } from 'react'
import { bufferSource } from '../../crypto/encoding'
import { challenge, decodeMedia, limited, mediaLabel, type Snap } from '../../messaging/media'
import { formatTime } from '../format'
import { SwipeReply } from './SwipeReply'

/** Shown in the chat like any photo, so nobody has to open it to see it. */
export const inline = (s: Snap) => !s.to && (s.mode === 'keep' || s.mode === 'day') && s.mime.startsWith('image')

/** Anyone in the chat can still see it, so it can be quoted. */
export const quotable = (s: Snap) => !s.to && (s.mode === 'keep' || s.mode === 'day')
export const snapQuote = (s: Snap) => {
  const label = mediaLabel(s)
  return `${label === 'Video' ? '🎥' : label === 'Voice note' ? '🎙️' : '📷'} ${s.caption || label}`
}

const extra: Partial<Record<Snap['mode'], string>> = { once: ' · view once', ten: ' · 10 seconds', story: ' · story' }

/** A photo, video, voice note or creative game in its place in the conversation. */
export function SnapCard({ snap: s, self, name, showName, over, replies = 0, open, onReply, onReact }: {
  snap: Snap; self: string; name: (pub: string) => string; showName: boolean; over: boolean; replies?: number; open: () => void
  onReply?: () => void
  onReact: (emoji: string, on: boolean) => void
}) {
  const mine = s.from === self
  const gone = !mine && limited(s.mode) && s.opened.includes(self)
  const label = mediaLabel(s)
  const icon = challenge(s.mode) ? { draw: '🎨', caption: '💬', hunt: '🔎' }[s.mode] : gone ? '✓' :
    label === 'Video' ? '🎥' : label === 'Voice note' ? '🎙️' : '📷'
  const opened = s.opened.filter(p => p !== s.from)
  const detail = challenge(s.mode) ? over ? 'Finished' : mine ? replies ? `${replies} ${{ draw: 'guess', caption: 'caption', hunt: 'photo' }[s.mode]}${replies === 1 ? '' : s.mode === 'draw' ? 'es' : 's'} · Tap to see` : 'Nobody has replied yet' : s.mode === 'draw' ? 'Tap to guess' : 'Tap to join in' :
    gone ? 'Opened' :
    mine ? opened.length ? 'Opened by ' + opened.map(name).join(', ') : s.queued || s.acked ? s.mode === 'story' ? 'Added to the story' : 'Not opened yet' : 'Waiting to send' :
    (label === 'Voice note' ? 'Tap to listen' : 'Tap to view') + (extra[s.mode] ?? '')
  const src = useThumbnail(s)
  return (
    <SwipeReply className={`mb-2 flex flex-col ${mine ? 'items-end' : 'items-start'}`} data-testid="snap" onReply={onReply}>
      <button type="button" disabled={gone} onClick={open}
        aria-label={`${name(s.from)}${s.to ? ' → ' + name(s.to) : ''} · ${label}${src ? '' : ' · ' + detail}`}
        className={`max-w-[85%] rounded-2xl text-left shadow-sm transition active:brightness-95 sm:max-w-[70%] ${src ? 'p-1' : 'px-3 py-2'} ${
          !mine && !gone && !over && !src ? 'bg-brand-700 text-white' : mine ? 'bg-brand-100 text-slate-900 dark:bg-brand-800 dark:text-white' :
          'bg-white text-slate-900 dark:bg-ink-700 dark:text-slate-100'}`}>
        {showName && !mine && <span className={`block text-[13px] font-semibold ${src ? 'px-2 py-0.5' : ''}`}>{name(s.from)}</span>}
        {src ? <>
          <img src={src} alt="Photo in chat" className="max-h-72 rounded-xl" />
          {s.caption && <span className="block px-2 pt-1 break-words">{s.caption}</span>}
          <span className="block px-2 text-right text-[11px] opacity-70">{formatTime(s.ts)}</span>
        </> : (
          <span className="flex items-center gap-3">
            <span aria-hidden className="text-2xl">{icon}</span>
            <span className="min-w-0">
              <span className="block font-semibold">{label}{s.to && (mine ? ' for ' + name(s.to) : ' just for you')}</span>
              <span className="block text-sm opacity-80">{detail}</span>
            </span>
            <span className="self-end text-[11px] opacity-70">{formatTime(s.ts)}</span>
          </span>
        )}
      </button>
      <Reactions list={s.reactions} react={onReact} />
    </SwipeReply>
  )
}

export function Reactions({ list, react }: { list: Snap['reactions']; react: (emoji: string, on: boolean) => void }) {
  if (!list.length) return null
  return (
    <div className="-mt-1 flex flex-wrap gap-1 px-1">
      {list.map((r) => (
        <button
          key={r.emoji}
          type="button"
          onClick={() => react(r.emoji, !r.mine)}
          aria-label={`${r.emoji} ${r.count}${r.mine ? ', including you' : ''}`}
          className={`relative inline-flex h-7 items-center gap-1 rounded-full px-2 text-sm shadow-sm ring-1 ${r.mine ? 'bg-brand-50 ring-brand-600/40 dark:bg-brand-800/40' : 'bg-white ring-slate-900/10 dark:bg-ink-700 dark:ring-white/10'}`}
        >
          <span>{r.emoji}</span>
          {r.count > 1 && <span className="text-xs text-slate-600 dark:text-slate-300">{r.count}</span>}
        </button>
      ))}
    </div>
  )
}

export function useThumbnail(s: Snap) {
  const blob = useMemo(() => {
    if (!inline(s) || s.data.length < s.parts.length) return
    try { return new Blob(decodeMedia(s).map(bufferSource), { type: s.mime }) } catch { return }
  }, [s.id, s.data.length])
  const [src, setSrc] = useState('')
  useEffect(() => {
    if (!blob) return
    const url = URL.createObjectURL(blob)
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [blob])
  return blob && src
}
