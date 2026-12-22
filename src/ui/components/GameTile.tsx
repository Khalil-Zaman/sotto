import { cardGames, isLudo, type CardKind } from '../../messaging/cards'
import { games } from '../../messaging/games'
import { soloName, type SoloGame } from '../../messaging/solo'
import { Token } from './StrategyBoard'

const suit: Record<Exclude<CardKind, 'ludo' | 'ludoClassic'>, [string, string]> = { teen: ['♠', '5'], rummy: ['♥', '7'], palace: ['♠', '10'], presidents: ['♣', 'A'], eights: ['♠', '8'] }

function Picture({ game: g }: { game: SoloGame }) {
  if (isLudo(g)) return (
    <span aria-hidden className="grid size-[60px] shrink-0 grid-cols-2 place-items-center gap-1 rounded-xl bg-white p-2 shadow-inner ring-1 ring-slate-900/10">
      {['bg-emerald-600', 'bg-amber-400', 'bg-rose-600', 'bg-sky-600'].map(c => <span key={c} className={`size-5 rounded-full ${c}`} />)}
    </span>
  )
  if (g === 'chess' || g === 'checkers') return (
    <span aria-hidden className="grid size-[60px] shrink-0 place-items-center rounded-xl bg-brand-800 p-2"><Token kind={g} piece={g === 'chess' ? 'N' : 'K'} /></span>
  )
  if (Object.hasOwn(games, g)) return (
    <span aria-hidden className="grid size-[60px] shrink-0 grid-cols-3 place-items-center gap-1 rounded-xl bg-brand-800 p-2">
      {[...(g === 'four' ? '   O  XXO' : 'X OOXX  O')].map((m, i) =>
        <span key={i} className={`size-3 ${g === 'four' ? 'rounded-full' : 'rounded-sm'} ${m === 'X' ? 'bg-brand-100' : m === 'O' ? 'bg-rose-300' : 'bg-white/15'}`} />)}
    </span>
  )
  const [back, front] = suit[g as keyof typeof suit]
  return (
    <span aria-hidden className="flex size-[60px] shrink-0 items-center justify-center -space-x-3 rounded-xl bg-[#104c44]">
      <span className="grid h-10 w-7 -rotate-12 place-items-center rounded bg-white text-ink-900 shadow">{back}</span>
      <span className="grid h-10 w-7 rotate-12 place-items-center rounded bg-white text-lg font-bold text-rose-700 shadow">{front}</span>
    </span>
  )
}

/** A big, tappable game. */
export function GameTile({ game: g, solo, note, disabled, onClick }: {
  game: SoloGame; solo?: boolean; note?: string; disabled?: boolean; onClick: () => void
}) {
  const cards = Object.hasOwn(cardGames, g) ? cardGames[g as CardKind] : undefined
  return (
    <button disabled={disabled} onClick={onClick} className="game-tile">
      <Picture game={g} />
      <span>
        <span className="block leading-tight font-semibold">{soloName(g)}</span>
        <span className={`mt-0.5 block text-xs ${note ? 'font-bold text-brand-700 dark:text-brand-100' : 'text-slate-600 dark:text-slate-300'}`}>
          {note ?? (solo ? cards && !isLudo(g) ? 'Cards' : 'Board' : cards ? cards.min === cards.max ? `${cards.min} players` : `${cards.min}–${cards.max} players` : '2 players')}
        </span>
      </span>
    </button>
  )
}

/** Games drawn as one dark, full-screen table. */
export const fullTable = (kind: string) => kind === 'teen' || isLudo(kind)

/** Pictures for computer players. */
export const botFace = (pub: string) => ({ bot1: { emoji: '🦊', color: '#f59e0b' }, bot2: { emoji: '🐼', color: '#38bdf8' }, bot3: { emoji: '🐱', color: '#a78bfa' } } as Record<string, { emoji: string; color: string }>)[pub]
