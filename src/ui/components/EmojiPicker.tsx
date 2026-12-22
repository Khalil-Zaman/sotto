import { useState } from 'react'
import { emojiGroups } from '../emojis'

const KEY = 'sotto.emojis'
const recent = () => (localStorage.getItem(KEY) ?? '').split(' ').filter(Boolean)

export function EmojiPicker({ pick, className = 'h-64' }: { pick: (emoji: string) => void; className?: string }) {
  const [used] = useState(recent) // fixed while open, so nothing moves under a finger
  const groups = used.length ? [['Recent', used] as [string, string[]], ...emojiGroups] : emojiGroups
  return (
    <div role="group" aria-label="Emojis" className={`overflow-y-auto overscroll-contain ${className}`}>
      {groups.map(([title, list]) => (
        <section key={title} className="mb-2">
          <h3 className="px-1 py-1 text-xs font-semibold text-slate-500 dark:text-slate-400">{title}</h3>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))]">
            {list.map(e => (
              <button key={e} type="button" aria-label={e} className="grid h-11 place-items-center rounded-lg text-2xl hover:bg-slate-900/5 active:scale-90 dark:hover:bg-white/10"
                onClick={() => {
                  localStorage.setItem(KEY, [e, ...recent().filter(x => x !== e)].slice(0, 16).join(' '))
                  pick(e)
                }}>{e}</button>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
