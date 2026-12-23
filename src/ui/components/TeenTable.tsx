import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  cardGames, dealText, face, handDone, joinText, options, playText, rank, suits, teenTarget, trick, trickWinner,
  type CardRound, type Table,
} from '../../messaging/cards'
import { Avatar, Button } from './common'

export type Face = { emoji: string; color: string } | undefined

const red = (c: number) => c % 4 === 1 || c % 4 === 2
const suitNames = ['Clubs', 'Diamonds', 'Hearts', 'Spades']

/** Teen Do Paanch. The table fills the screen, with your cards always in reach at the bottom. */
export function TeenTable({ round: r, self, name, busy, send, seed, avatar, again, againLabel, solo }: {
  round: CardRound
  self: string
  name: (pub: string) => string
  busy: boolean
  send: (text: string, parent: string) => void
  seed: (round: string) => string
  avatar?: (pub: string) => Face
  again?: () => void
  againLabel?: string
  solo?: boolean
}) {
  const t = r.table
  const seat = r.players.indexOf(self)
  const tip = r.moves.at(-1) ?? r.id
  // The next player sits on your right, as around a real table.
  const me = Math.max(0, seat)
  const [right, left] = [(me + 1) % 3, (me + 2) % 3]
  const who = (i: number) => r.players[i] === undefined ? 'Open seat' : name(r.players[i]!)
  // A quick second tap must not also play from the hand that follows.
  const last = useRef(0)
  const once = (text: string, parent: string) => {
    if (Date.now() - last.current < 350) return
    last.current = Date.now()
    send(text, parent)
  }
  const play = (text: string) => once(text, tip)
  // Leave the last trick on the table long enough to see who won it.
  const done = !!t && handDone(t)
  const [scored, setScored] = useState(done)
  useEffect(() => {
    if (!done) return setScored(false)
    const timer = setTimeout(() => setScored(true), 1600)
    return () => clearTimeout(timer)
  }, [done])
  const seatProps = (i: number) => ({ t, i, name: who(i), face: r.players[i] === undefined ? undefined : avatar?.(r.players[i]!) })

  return (
    <>
      <div className="teen">
        <div className="flex items-start justify-between gap-2 px-3 pt-3">
          <Player {...seatProps(left)} />
          {t && <div className="shrink-0 pt-1 text-center text-xs text-teal-100">
            <span className="block">Hand {t.teen!.hand + 1} of 3</span>
            {t.teen!.trump !== undefined && (
              <span key={t.teen!.hand} aria-label={'Trumps: ' + suitNames[t.teen!.trump]} className="anim-pop mt-1 inline-flex items-center gap-1 rounded-full bg-white py-0.5 pr-2 pl-2 font-bold text-ink-900 shadow">
                <span className={`text-xl leading-none ${red(t.teen!.trump) ? 'text-rose-700' : ''}`}>{suits[t.teen!.trump]}</span>Trumps
              </span>
            )}
          </div>}
          <Player {...seatProps(right)} flip />
        </div>
        {t ? <Middle t={t} scored={done && scored} me={me} left={left} right={right} seat={seat} who={who} busy={busy} play={play} again={again} againLabel={againLabel} solo={solo} />
          : <Lobby r={r} seat={seat} busy={busy} who={who} join={() => once(joinText(seed(r.id)), r.id)} deal={() => once(dealText(r.moves, seed(r.id)), tip)} />}
        <div className="flex items-center justify-center px-3"><Player {...seatProps(me)} wide /></div>
        {t && seat >= 0 ? <Hand t={t} seat={seat} busy={busy} play={play} /> : <div className="h-4" />}
      </div>
      <details className="mt-3 px-1 text-sm">
        <summary className="min-h-11 cursor-pointer py-2.5 font-semibold">How to play</summary>
        <p className="leading-relaxed">{cardGames.teen.rules}</p>
        {!solo && <p className="mt-2 text-xs">Hands are hidden on screen, but anyone with the chat history can work them out. Play with people you trust.</p>}
      </details>
    </>
  )
}

/** Who sits there, and how many of the tricks they need they have. */
function Player({ t, i, name, face, flip, wide }: { t?: Table; i: number; name: string; face: Face; flip?: boolean; wide?: boolean }) {
  const g = t?.teen
  const need = g ? teenTarget(g.hand, i) : 0
  const won = g?.tricks[i] ?? 0
  const active = !!t && t.current === i && !handDone(t)
  return (
    <div className={`flex min-w-0 items-center gap-2 ${wide ? '' : 'flex-1'} ${flip ? 'flex-row-reverse text-right' : ''}`}>
      <span className={`shrink-0 rounded-full p-0.5 transition ${active ? 'teen-active' : 'bg-white/15'}`}>
        <Avatar emoji={face?.emoji ?? '🙂'} color={face?.color ?? '#14b8a6'} size={wide ? 32 : 40} />
      </span>
      <span className={`flex min-w-0 flex-col ${flip ? 'items-end' : ''}`}>
        <span className="block max-w-full truncate text-sm font-semibold">{name}</span>
        {g && <span role="img" aria-label={`${name}: ${won} of ${need} tricks`} className={`flex flex-wrap items-center gap-[3px] pt-0.5 ${wide ? '' : 'w-[52px]'} ${flip ? 'flex-row-reverse' : ''}`}>
          {Array.from({ length: Math.max(need, won) }, (_, n) => (
            <span key={n} className={`${wide ? 'size-2.5' : 'size-2'} shrink-0 rounded-full ${n >= need ? 'bg-emerald-300' : n < won ? 'bg-amber-300' : 'border border-white/60'}`} />
          ))}
        </span>}
      </span>
    </div>
  )
}

function Status({ children }: { children: ReactNode }) {
  return <p role="status" className="px-3 text-center text-[15px] font-semibold">{children}</p>
}

function Lobby({ r, seat, busy, who, join, deal }: { r: CardRound; seat: number; busy: boolean; who: (i: number) => string; join: () => void; deal: () => void }) {
  const missing = 3 - r.players.length
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
      <div className="flex -space-x-3" aria-hidden>
        {[46, 47, 45].map((c, i) => <span key={c} className={['-rotate-12', '-translate-y-1', 'rotate-12'][i]}><Card c={c} /></span>)}
      </div>
      <Status>{missing ? `Waiting for ${missing} more` : seat === 0 ? 'Everyone’s here' : seat > 0 ? `Waiting for ${who(0)} to deal` : 'Table full'}</Status>
      {seat === 0 ? <Button className="min-h-12 w-full max-w-xs text-lg" disabled={busy || missing > 0} onClick={deal}>Deal cards</Button>
        : seat < 0 && missing > 0 && <Button className="min-h-12 w-full max-w-xs text-lg" disabled={busy} onClick={join}>Join table</Button>}
    </div>
  )
}

function Middle({ t, scored, me, left, right, seat, who, busy, play, again, againLabel, solo }: {
  t: Table; scored: boolean; me: number; left: number; right: number; seat: number; who: (i: number) => string
  busy: boolean; play: (text: string) => void; again?: () => void; againLabel?: string; solo?: boolean
}) {
  const g = t.teen!
  const mine = t.current === seat
  const turn = who(t.current)
  if (scored) return <Score t={t} seat={seat} who={who} busy={busy} play={play} again={again} againLabel={againLabel} solo={solo} />
  if (g.trump === undefined) return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3">
      <Status>{mine ? 'Pick trumps' : `${turn} is picking trumps`}</Status>
      {mine && <div className="flex gap-2">
        {[3, 2, 0, 1].map(suit => (
          <button key={suit} aria-label={suitNames[suit]} disabled={busy} onClick={() => play(playText({ action: 'trump', suit }))}
            className={`grid size-16 place-items-center rounded-2xl bg-white text-4xl shadow-lg transition active:scale-95 ${red(suit) ? 'text-rose-700' : 'text-ink-900'}`}>{suits[suit]}</button>
        ))}
      </div>}
    </div>
  )
  const swap = g.swaps[0]
  if (swap) return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3">
      {mine && <span key={t.drawn} className="anim-pop"><Card c={t.drawn!} /></span>}
      <Status>{mine ? `You took this from ${who(swap.from)}. Tap a card to give back.`
        : swap.from === seat ? `${turn} took one of your cards` : `${turn} is swapping a card with ${who(swap.from)}`}</Status>
    </div>
  )
  const done = t.pile.length === 3
  const winner = done ? trickWinner(t.pile, g.trump) : -1
  const taker = (t.leader + winner) % 3
  const led = trick(t)[0]
  const follow = mine && led !== undefined && t.seats[seat]!.hand.some(c => c % 4 === led % 4)
  const spots: Record<number, string> = { [me]: 'teen-bottom', [left]: 'teen-left', [right]: 'teen-right' }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="relative min-h-0 flex-1" role="group" aria-label="Trick">
        {t.pile.map((c, i) => {
          const from = (t.leader + i) % 3
          return <span key={c} role="img" aria-label={`${who(from)}: ${face(c)}${i === winner ? ', won the trick' : ''}`} className={`teen-spot ${spots[from]} ${done && i !== winner ? 'opacity-55' : ''}`}><Card c={c} won={i === winner} /></span>
        })}
      </div>
      <Status>
        {done ? `${who(taker)} won it${mine && !handDone(t) ? '. Lead a card' : ''}`
          : !mine ? `Waiting for ${turn}` : led === undefined ? 'You lead' : follow ? `Your turn · follow ${suits[led % 4]}` : 'Your turn · play anything'}
      </Status>
    </div>
  )
}

function Score({ t, seat, who, busy, play, again, againLabel, solo }: {
  t: Table; seat: number; who: (i: number) => string; busy: boolean; play: (text: string) => void; again?: () => void; againLabel?: string; solo?: boolean
}) {
  const g = t.teen!
  const over = t.winners.length > 0
  const next = () => play(playText(options(t)[0]!))
  const names = t.winners.map(who).join(' & ')
  return (
    <div className="flex flex-1 items-center justify-center px-4">
      <div className="teen-score w-full max-w-sm rounded-3xl bg-white p-5 text-ink-900 shadow-2xl">
        <p role="status" className="mb-3 text-center text-xl font-bold">
          {over ? t.winners.length > 1 ? `🤝 ${names} tied` : `🏆 ${names} won!` : `Hand ${g.hand + 1} done`}
        </p>
        <table className="w-full text-left">
          <thead className="text-xs text-slate-600"><tr><th className="font-medium">Player</th><th className="text-center font-medium">This hand</th><th className="text-right font-medium">Total</th></tr></thead>
          <tbody>
            {(over ? t.out : [0, 1, 2]).map(i => {
              const by = g.tricks[i]! - teenTarget(g.hand, i)
              return <tr key={i} className="border-t border-slate-200">
                <td className="max-w-28 truncate py-2 font-semibold">{who(i)}</td>
                <td className="text-center">{g.tricks[i]} of {teenTarget(g.hand, i)} <b className={by < 0 ? 'text-rose-700' : 'text-brand-700'}>{by > 0 ? '+' + by : by < 0 ? '−' + -by : '✓'}</b></td>
                <td className="text-right text-lg font-bold">{g.totals[i]}</td>
              </tr>
            })}
          </tbody>
        </table>
        <div className="mt-4">
          {over ? again && <Button className="w-full" disabled={busy && !solo} onClick={again}>{againLabel ?? 'Play again'}</Button>
            : solo || t.current === seat ? <Button className="w-full" disabled={busy && !solo} onClick={next}>Deal next hand</Button>
              : <p className="text-center text-sm">Waiting for {who(t.current)} to deal</p>}
        </div>
      </div>
    </div>
  )
}

function Hand({ t, seat, busy, play }: { t: Table; seat: number; busy: boolean; play: (text: string) => void }) {
  const g = t.teen!
  const active = t.current === seat && !busy && g.trump !== undefined && !handDone(t)
  const plays = new Map(!active ? [] : options(t).map(p => [p.action === 'play' ? p.cards[0]! : p.action === 'give' ? p.card : -1, playText(p)] as const))
  // Trumps first, then suits in alternating colours, high to low.
  const order = [3, 2, 0, 1].sort((a, b) => Number(b === g.trump) - Number(a === g.trump))
  const cards = [...t.seats[seat]!.hand].sort((a, b) => order.indexOf(a % 4) - order.indexOf(b % 4) || rank(b) - rank(a))
  const split = cards.length > 6 ? Math.ceil(cards.length / 2) : cards.length
  return (
    <section aria-label="Your cards" className="teen-hand">
      {[cards.slice(0, split), cards.slice(split)].map((row, n) => !!row.length && (
        <div key={n} className={`flex justify-center gap-1 ${row.length > 5 ? 'teen-six' : ''}`}>
          {row.map(c => (
            <button key={c} aria-label={face(c)} disabled={!plays.has(c)} onClick={() => play(plays.get(c)!)}
              className={`teen-in rounded-[calc(var(--card)*.14)] transition ${active ? plays.has(c) ? '-translate-y-1 active:scale-95' : 'brightness-[.55]' : ''} ${c === g.given[seat] || (c === t.drawn && active) ? 'ring-3 ring-amber-300' : ''}`}><Card c={c} /></button>
          ))}
        </div>
      ))}
    </section>
  )
}

function Card({ c, won }: { c: number; won?: boolean }) {
  return (
    <span className={`teen-card ${red(c) ? 'text-rose-700' : 'text-ink-900'} ${won ? 'ring-4 ring-amber-300' : ''}`}>
      <span className="teen-rank">{face(c).slice(0, -1)}</span><span className="teen-suit">{suits[c % 4]}</span>
    </span>
  )
}
