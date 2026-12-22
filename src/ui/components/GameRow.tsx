import { cardGames, type CardKind } from '../../messaging/cards'
import { games } from '../../messaging/games'
import { soloName, type SoloGame } from '../../messaging/solo'
import { Token } from './StrategyBoard'

const suit: Record<CardKind, [string, string]> = { rummy: ['♥', '7'], palace: ['♠', '10'], presidents: ['♣', 'A'], eights: ['♠', '8'] }
const hints = { chess: 'Checkmate the king', checkers: 'Jump, capture and crown', crosses: 'Line up three', four: 'Line up four' }

function Picture({ game: g }: { game: SoloGame }) {
  if (g === 'chess' || g === 'checkers') return (
    <span aria-hidden className="grid size-[60px] shrink-0 place-items-center rounded-xl bg-brand-800 p-2"><Token kind={g} piece={g === 'chess' ? 'N' : 'K'} /></span>
  )
  if (Object.hasOwn(games, g)) return (
    <span aria-hidden className="grid size-[60px] shrink-0 grid-cols-3 place-items-center gap-1 rounded-xl bg-brand-800 p-2">
      {[...(g === 'four' ? '   O  XXO' : 'X OOXX  O')].map((m, i) =>
        <span key={i} className={`size-3 ${g === 'four' ? 'rounded-full' : 'rounded-sm'} ${m === 'X' ? 'bg-brand-100' : m === 'O' ? 'bg-rose-300' : 'bg-white/15'}`} />)}
    </span>
  )
  const [back, front] = suit[g as CardKind]
  return (
    <span aria-hidden className="flex size-[60px] shrink-0 items-center justify-center -space-x-3 rounded-xl bg-[#104c44]">
      <span className="grid h-10 w-7 -rotate-12 place-items-center rounded bg-white text-ink-900 shadow">{back}</span>
      <span className="grid h-10 w-7 rotate-12 place-items-center rounded bg-white text-lg font-bold text-rose-700 shadow">{front}</span>
    </span>
  )
}

export function GameRow({ game: g, solo, action = 'Start', disabled, onClick }: {
  game: SoloGame; solo?: boolean; action?: string; disabled?: boolean; onClick: () => void
}) {
  const cards = Object.hasOwn(cardGames, g) ? cardGames[g as CardKind] : undefined
  return (
    <button disabled={disabled} onClick={onClick}
      className="flex w-full items-center gap-3 rounded-xl py-3 text-left hover:bg-brand-50 dark:hover:bg-ink-700">
      <Picture game={g} />
      <span className="flex-1 font-semibold">{soloName(g)}
        <span className="block text-xs font-normal text-slate-600 dark:text-slate-300">
          {cards ? cards.hint + (solo ? '' : ` · ${cards.min}–5 players`) : hints[g as keyof typeof hints]}
        </span>
      </span>
      <span className="pr-2 text-sm font-bold text-brand-700 dark:text-brand-100">{action}</span>
    </button>
  )
}
