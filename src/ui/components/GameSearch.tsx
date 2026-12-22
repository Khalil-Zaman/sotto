export function GameSearch({ value, change }: { value: string; change: (query: string) => void }) {
  return (
    <div className="relative mb-5">
      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-4 grid place-items-center">🔍</span>
      <input type="search" enterKeyHint="search" aria-label="Search games" placeholder="Search games" value={value} onChange={e => change(e.target.value)}
        autoComplete="off" className="min-h-12 w-full rounded-2xl bg-white pr-4 pl-11 text-base text-slate-900 shadow-sm outline-none focus:ring-2 focus:ring-brand-600 dark:bg-ink-800 dark:text-white" />
    </div>
  )
}
