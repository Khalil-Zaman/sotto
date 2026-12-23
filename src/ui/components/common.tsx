import { useEffect, useRef, type ReactNode } from 'react'
import { CloseIcon } from './icons'

export function Avatar({
  emoji,
  color,
  size = 40,
  online,
  label,
}: {
  emoji: string
  color: string
  size?: number
  online?: boolean
  label?: string
}) {
  return (
    <span className="relative inline-flex shrink-0" role={label ? 'img' : undefined} aria-label={label}>
      <span
        className="inline-flex items-center justify-center rounded-full select-none"
        style={{ width: size, height: size, backgroundColor: color + '33', fontSize: size * 0.52 }}
        aria-hidden="true"
      >
        {emoji}
      </span>
      {online && (
        <span
          className="absolute right-0 bottom-0 block rounded-full bg-emerald-500 ring-2 ring-white dark:ring-ink-900"
          style={{ width: size * 0.28, height: size * 0.28 }}
        />
      )}
    </span>
  )
}

/** Stacked avatars for a group conversation. */
export function GroupAvatar({ members, size = 48 }: { members: { emoji: string; color: string }[]; size?: number }) {
  if (members.length <= 1) {
    const m = members[0] ?? { emoji: '💬', color: '#0f766e' }
    return <Avatar emoji={m.emoji} color={m.color} size={size} />
  }
  const [a, b] = members
  const small = Math.round(size * 0.68)
  return (
    <span className="relative inline-block shrink-0" style={{ width: size, height: size }} aria-hidden="true">
      <span className="absolute top-0 left-0">
        <Avatar emoji={a!.emoji} color={a!.color} size={small} />
      </span>
      <span className="absolute right-0 bottom-0 rounded-full ring-2 ring-white dark:ring-ink-900">
        <Avatar emoji={b!.emoji} color={b!.color} size={small} />
      </span>
    </span>
  )
}

export function IconButton({
  label,
  onClick,
  children,
  className = '',
  disabled,
}: {
  label: string
  onClick?: () => void
  children: ReactNode
  className?: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex h-11 w-11 items-center justify-center rounded-full text-slate-600 transition hover:bg-slate-900/5 active:bg-slate-900/10 disabled:opacity-40 dark:text-slate-300 dark:hover:bg-white/10 ${className}`}
    >
      {children}
    </button>
  )
}

export function Button({
  children,
  onClick,
  variant = 'primary',
  type = 'button',
  disabled,
  className = '',
}: {
  children: ReactNode
  onClick?: () => void
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost'
  type?: 'button' | 'submit'
  disabled?: boolean
  className?: string
}) {
  const styles = {
    primary: 'bg-brand-700 text-white hover:bg-brand-800 active:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-700',
    secondary:
      'bg-slate-100 text-slate-900 hover:bg-slate-200 dark:bg-ink-700 dark:text-slate-100 dark:hover:bg-ink-600',
    danger: 'bg-red-600 text-white hover:bg-red-700',
    ghost: 'text-brand-700 hover:bg-brand-50 dark:text-brand-500 dark:hover:bg-white/5',
  }[variant]
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-[15px] font-semibold transition disabled:opacity-50 ${styles} ${className}`}
    >
      {children}
    </button>
  )
}

/** Bottom sheet on phones, centred dialog on larger screens. `full` covers the whole screen, for games. */
export function Sheet({
  open,
  onClose,
  title,
  full,
  dark,
  children,
}: {
  open: boolean
  onClose: () => void
  title: string
  full?: boolean
  dark?: boolean
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  // A new handler each render must not move the focus: that would close the keyboard.
  const closing = useRef(onClose)
  closing.current = onClose
  useEffect(() => {
    if (!open) return
    const prev = document.activeElement as HTMLElement | null
    // Only the one on top closes.
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && [...document.querySelectorAll('[role=dialog]')].at(-1) === ref.current && closing.current()
    window.addEventListener('keydown', onKey)
    const first = ref.current?.querySelector<HTMLElement>('input, textarea, button:not([data-close])')
    ;(first ?? ref.current)?.focus()
    return () => {
      window.removeEventListener('keydown', onKey)
      prev?.focus?.()
    }
  }, [open])
  // Opening a game from far down the list starts at its top.
  useEffect(() => { ref.current?.scrollTo(0, 0) }, [title, full])
  if (!open) return null
  return (
    <div className={`anim-fade fixed inset-0 z-40 flex items-end justify-center bg-black/40 sm:items-center ${dark ? 'dark' : ''}`} onClick={onClose}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`pb-safe w-full overflow-y-auto bg-white outline-none dark:bg-ink-800 ${full ? 'h-app' : 'anim-sheet max-h-[90dvh] rounded-t-3xl shadow-2xl sm:max-w-md sm:rounded-3xl'}`}
      >
        <div className={`sticky top-0 z-10 flex items-center justify-between bg-white/95 px-5 pb-2 backdrop-blur dark:bg-ink-800/95 ${full ? 'pt-[max(0.5rem,env(safe-area-inset-top))]' : 'pt-4'}`}>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-50">{title}</h2>
          <button
            data-close
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="inline-flex h-10 w-10 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10"
          >
            <CloseIcon size={20} />
          </button>
        </div>
        <div className={full ? 'pl-safe pr-safe' : ''}><div className={`pb-6 ${full ? 'game-stage mx-auto max-w-2xl px-3' : 'px-5'}`}>{children}</div></div>
      </div>
    </div>
  )
}

/** One of a chat's tabs, shown in place of the conversation. */
export function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="pl-safe pr-safe pb-safe min-h-0 flex-1 overflow-y-auto bg-slate-50 text-slate-900 dark:bg-ink-900 dark:text-slate-100">
      <div className="mx-auto max-w-xl px-4 py-4">{children}</div>
    </section>
  )
}

/** Things few people need, out of the way. */
export function Advanced({ children }: { children: ReactNode }) {
  return (
    <details className="mb-6">
      <summary className="min-h-11 cursor-pointer px-1 py-3 font-semibold text-slate-600 dark:text-slate-300">Advanced</summary>
      <div className="pt-2">{children}</div>
    </details>
  )
}

export function Toggle({
  checked,
  onChange,
  label,
  description,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  description?: string
}) {
  return (
    <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4 py-2">
      <span>
        <span className="block text-[15px] text-slate-900 dark:text-slate-100">{label}</span>
        {description && <span className="block text-sm text-slate-500 dark:text-slate-400">{description}</span>}
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className={`relative h-7 w-12 shrink-0 rounded-full transition peer-focus-visible:ring-2 peer-focus-visible:ring-brand-500 ${checked ? 'bg-brand-600' : 'bg-slate-300 dark:bg-ink-600'}`}
      >
        <span
          className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${checked ? 'left-[22px]' : 'left-0.5'}`}
        />
      </span>
    </label>
  )
}

export function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="mb-6">
      {title && (
        <h3 className="mb-2 px-1 text-xs font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
          {title}
        </h3>
      )}
      <div className="rounded-2xl bg-white px-4 py-1 shadow-sm ring-1 ring-slate-900/5 dark:bg-ink-800 dark:ring-white/5">
        {children}
      </div>
    </section>
  )
}

export function Spinner({ size = 18 }: { size?: number }) {
  return (
    <span
      className="inline-block animate-spin rounded-full border-2 border-current border-t-transparent"
      style={{ width: size, height: size }}
      aria-hidden="true"
    />
  )
}

export function TopBar({ children }: { children: ReactNode }) {
  return (
    <header className="pt-safe pl-safe pr-safe sticky top-0 z-20 border-b border-slate-900/5 bg-white/90 backdrop-blur-md dark:border-white/5 dark:bg-ink-800/90">
      <div className="flex h-14 items-center gap-1 px-2">{children}</div>
    </header>
  )
}
