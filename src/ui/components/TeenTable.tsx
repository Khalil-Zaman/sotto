import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  cardGames, dealText, handDone, joinText, options, playText, startText, teenAt, teenTarget, trick, trickWinner,
  type CardRound, type Table,
} from '../../messaging/cards'
import { navigate } from '../router'
import { Avatar, Button, Sheet } from './common'
import { ChatIcon, MenuIcon } from './icons'
import { Face as CardFace, Inlay, Suit, suitNames } from './teen/art'
import { isMuted, setMuted, wake } from './teen/fx'
import type { View } from './teen/layout'
import { GATHER, Stage } from './teen/Stage'

export type Face = { emoji: string; color: string } | undefined

/** What the rest of the page offers. The table fills the screen, so it opens from there. */
export interface TableExtras {
  menu?: ReactNode
  chat?: { count: number; body: ReactNode }
  invite?: () => void
}

/** How long to leave the table as it is before the computer plays, so each move can be followed. */
export function teenPause(t: Table) {
  const g = t.teen!
  return g.trump === undefined ? GATHER + 1900 : g.swaps.length || !g.seen.length ? 2000 : t.pile.length === 3 ? 1750 : 900
}

/** In a shared game the computer's turns arrive all at once. Show them one at a time. */
function usePlayback(t: Table | undefined) {
  const total = t?.teen!.log.length ?? 0
  // The computer deals as soon as a hand ends. Opening the table then still starts with that score.
  const [shown, setShown] = useState(() => {
    if (!t?.teen!.bots || !total) return total
    const before = teenAt(t, total - 1)
    return handDone(before) && before.current >= 3 - before.teen!.bots ? total - 1 : total
  })
  const at = Math.min(shown, total)
  const table = useMemo(() => !t || at === total ? t : teenAt(t, at), [t, at, total])
  const behind = at < total
  const bot = !!table && table.current >= 3 - table.teen!.bots
  const held = behind && bot && handDone(table) // the score waits for a tap
  const followed = useRef(true)
  useEffect(() => {
    if (shown > total) setShown(total) // an older move arrived late and changed the game
    if (!behind) { followed.current = true; return }
    if (held) return
    const timer = setTimeout(() => { followed.current = false; setShown(at + 1) }, followed.current && !bot ? 0 : teenPause(table!))
    return () => clearTimeout(timer)
  }, [shown, total, behind, held]) // eslint-disable-line react-hooks/exhaustive-deps
  return { table, behind, next: held ? () => setShown(at + 1) : undefined }
}

/** This pack starts at the 7s, so the stage numbers its cards from there. */
const LOW = 16
const low = (c: number) => c - LOW

/** Teen Do Paanch. The table fills the screen, with your cards always in reach at the bottom. */
export function TeenTable({ round: r, self, name, busy: sending, send, seed, avatar, again, againLabel, solo, menu, chat, invite }: {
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
} & TableExtras) {
  const { table: t, behind, next } = usePlayback(r.table)
  const busy = sending || behind
  const [sheet, setSheet] = useState<'menu' | 'chat'>()
  const [heard, setHeard] = useState(chat?.count ?? 0)
  const news = (chat?.count ?? 0) - heard
  const count = chat?.count ?? 0
  useEffect(() => { if (sheet === 'chat') setHeard(count) }, [sheet, count])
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
    const timer = setTimeout(() => setScored(true), 1900)
    return () => clearTimeout(timer)
  }, [done])
  const seatProps = (i: number) => ({ t, i, name: who(i), face: r.players[i] === undefined ? undefined : avatar?.(r.players[i]!) })

  const [root, setRoot] = useState<HTMLElement | null>(null)
  const [dealt, setDealt] = useState(!!t?.teen && t.teen.trump !== undefined)
  const [why, setWhy] = useState('')
  const [quiet, setQuiet] = useState(isMuted)
  useEffect(() => setWhy(''), [tip])
  const latest = useRef(play)
  latest.current = play
  const view = useMemo((): View | undefined => {
    if (!t) return
    const g = t.teen!
    const choosing = t.current === seat && !busy && g.trump !== undefined && !handDone(t)
    return {
      deal: `${t.seed}:${g.hand}`, hands: t.seats.map(s => s.hand.map(low)), stock: t.stock.map(low), played: g.seen.map(low), trick: t.pile.map(low),
      opener: (g.hand + 1) % 3, trump: g.trump, seat: seat < 0 ? undefined : seat, at: me, choosing,
      can: new Map(!choosing ? [] : options(t).flatMap(p => {
        const c = p.action === 'play' ? p.cards[0]! : p.action === 'give' ? p.card : undefined
        return c === undefined ? [] : [[low(c), () => latest.current(playText(p))] as const]
      })),
      fresh: c => c + LOW === g.given[seat] || (choosing && c + LOW === t.drawn),
    }
  }, [t, seat, me, busy])
  return (
    <>
      <div className="teen" ref={setRoot} onPointerDown={wake}>
        <div className="teen-rivals">
          <Player {...seatProps(left)} />
          {t && <div className="shrink-0 pt-1 text-center text-xs text-teal-100">
            <span className="block">Hand {t.teen!.hand + 1} of 3</span>
            {t.teen!.trump !== undefined && (
              <span key={t.teen!.hand} role="img" aria-label={'Trumps: ' + suitNames[t.teen!.trump]} className="anim-pop mt-1 inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 font-bold text-ink-900 shadow">
                <Suit s={t.teen!.trump} className="size-5" />Trumps
              </span>
            )}
          </div>}
          <Player {...seatProps(right)} flip />
        </div>
        {t ? <Middle t={t} seat={seat} who={who} busy={busy} play={play} dealt={dealt} why={why} scored={done && scored} />
          : <Lobby r={r} seat={seat} busy={busy} who={who} join={() => once(joinText(seed(r.id)), r.id)} deal={() => once(dealText(r.moves, seed(r.id)), tip)}
            fill={() => once(startText(r.moves, seed(r.id), 1), tip)} invite={invite} />}
        <div className="teen-me" inert={done && scored}>
          <button type="button" aria-label="Menu" className="teen-tool" onClick={() => setSheet('menu')}><MenuIcon size={22} /></button>
          <Player {...seatProps(me)} wide />
          {chat ? <button type="button" aria-label={'Game chat' + (news > 0 ? `, ${news} new` : '')} className="teen-tool" onClick={() => setSheet('chat')}>
            <ChatIcon size={22} />{news > 0 && <span aria-hidden className="teen-news">{news}</span>}
          </button> : <span className="size-11" />}
        </div>
        <div className={t ? 'teen-tray' : 'h-4'} data-tray />
        {t && view && root && <Stage view={view} table={root} name={who} ready={setDealt} celebrate={done && scored && t.winners.includes(seat)}
          blocked={() => { const led = trick(t)[0]; if (led !== undefined) setWhy(`${suitNames[led % 4]} was led, and you have some`) }} />}
        {t && done && scored && <Score t={t} seat={seat} who={who} busy={sending} play={play} next={next} again={again} againLabel={againLabel} solo={solo}
          open={setSheet} chat={chat && news} />}
      </div>
      <Sheet open={sheet === 'menu'} onClose={() => setSheet(undefined)} title="Teen Do Paanch">
        <div className="grid gap-4 text-slate-900 dark:text-slate-100" onClick={e => { if ((e.target as Element).closest('[data-done]')) setSheet(undefined) }}>
          <section className="text-sm">
            <h3 className="mb-1 font-semibold">How to play</h3>
            <p className="leading-relaxed">{cardGames.teen.rules}</p>
            {!solo && <p className="mt-2 text-xs">Hands are hidden on screen, but anyone with the chat history can work them out. Play with people you trust.</p>}
          </section>
          <Button variant="secondary" onClick={() => { setMuted(!quiet); setQuiet(!quiet) }}>{quiet ? 'Turn sound on' : 'Turn sound off'}</Button>
          {menu}
        </div>
      </Sheet>
      {chat && <Sheet open={sheet === 'chat'} onClose={() => setSheet(undefined)} title="Game chat">
        <div className="text-slate-900 dark:text-slate-100">{chat.body}</div>
      </Sheet>}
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
      <span data-face={i} className={`shrink-0 rounded-full p-0.5 transition ${active ? 'teen-active' : 'bg-white/15'}`}>
        <Avatar emoji={face?.emoji ?? '🙂'} color={face?.color ?? '#14b8a6'} size={wide ? 32 : 40} />
      </span>
      <span className={`flex min-w-0 flex-col ${flip ? 'items-end' : ''}`}>
        <span className="block max-w-full truncate text-sm font-semibold">{name}</span>
        {g && <span role="img" aria-label={`${name}: ${won} of ${need} tricks`} className={`flex flex-wrap items-center gap-[3px] pt-0.5 ${flip ? 'flex-row-reverse' : ''}`}>
          {Array.from({ length: Math.max(need, won) }, (_, n) => (
            <span key={n} className={`${wide ? 'size-2.5' : 'size-2'} shrink-0 rounded-full ${n >= need ? 'bg-emerald-300' : n < won ? 'bg-amber-300' : 'border border-white/60'}`} />
          ))}
        </span>}
        {g && <span className="text-xs whitespace-nowrap text-teal-50">Total {g.totals[i]! + (handDone(t!) ? 0 : won)}</span>}
      </span>
    </div>
  )
}

function Status({ children }: { children: ReactNode }) {
  return <p role="status" className="px-3 text-center text-[15px] font-semibold">{children}</p>
}

function Lobby({ r, seat, busy, who, join, deal, fill, invite }: {
  r: CardRound; seat: number; busy: boolean; who: (i: number) => string; join: () => void; deal: () => void; fill: () => void; invite?: () => void
}) {
  const missing = 3 - r.players.length
  const wide = 'min-h-12 w-full max-w-xs'
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
      <div className="teen-fan" aria-hidden>{[26, 31, 22].map(c => <span key={c}><CardFace c={c} /></span>)}</div>
      <Status>{missing ? `Waiting for ${missing} more` : seat === 0 ? 'Everyone’s here' : seat > 0 ? `Waiting for ${who(0)} to deal` : 'Table full'}</Status>
      {seat < 0 ? missing > 0 && <Button className={wide + ' text-lg'} disabled={busy} onClick={join}>Join table</Button>
        : !missing ? seat === 0 && <Button className={wide + ' text-lg'} disabled={busy} onClick={deal}>Deal cards</Button>
          : seat === 0 && missing === 1 ? <Button className={wide + ' text-lg'} disabled={busy} onClick={fill}>Add a computer player</Button>
            : <Button variant="secondary" className={wide} onClick={() => navigate({ name: 'solo', game: 'teen' })}>Play the computer instead</Button>}
      {seat >= 0 && missing > 0 && invite && <Button variant="secondary" className={wide} onClick={invite}>Invite someone</Button>}
    </div>
  )
}

function Middle({ t, seat, who, busy, play, dealt, why, scored }: {
  t: Table; seat: number; who: (i: number) => string; busy: boolean; play: (text: string) => void; dealt: boolean; why: string; scored: boolean
}) {
  const g = t.teen!
  const mine = t.current === seat
  const turn = who(t.current)
  const line = () => {
    if (!dealt) return 'Shuffling'
    if (g.trump === undefined) return mine ? 'Pick trumps' : `${turn} is picking trumps`
    const swap = g.swaps[0]
    if (swap) return mine ? `Tap a card to give back to ${who(swap.from)}` : swap.from === seat ? `${turn} took one of your cards` : `${turn} is swapping with ${who(swap.from)}`
    if (why) return why
    if (t.pile.length === 3) return `${who((t.leader + trickWinner(t.pile, g.trump)) % 3)} won it${mine && !handDone(t) ? '. Lead a card' : ''}`
    if (!mine) return `Waiting for ${turn}`
    const led = trick(t)[0]
    if (led === undefined) return 'You lead'
    return t.seats[seat]!.hand.some(c => c % 4 === led % 4) ? <>Your turn. Follow {suitNames[led % 4]!.toLowerCase()} <Suit s={led % 4} className="teen-led" /></> : 'Your turn. Play anything'
  }
  return (
    <div className="teen-middle">
      <div className="teen-arena" data-arena>
        <Inlay />
        {g.trump === undefined && mine && dealt && <div className="teen-suits">
          {[3, 2, 0, 1].map(suit => (
            <button key={suit} aria-label={suitNames[suit]} disabled={busy} onClick={() => play(playText({ action: 'trump', suit }))}><Suit s={suit} /></button>
          ))}
        </div>}
      </div>
      {scored ? <p className="text-[15px]">&nbsp;</p> : <Status>{line()}</Status>}
    </div>
  )
}

function Score({ t, seat, who, busy, play, next: skip, again, againLabel, solo, open, chat }: {
  /** The score covers the table's own buttons. `chat` is how many messages are new. */
  open: (sheet: 'menu' | 'chat') => void
  chat?: number
  /** The computer has already dealt, so this only moves the screen on. */
  next?: () => void
  t: Table; seat: number; who: (i: number) => string; busy: boolean; play: (text: string) => void; again?: () => void; againLabel?: string; solo?: boolean
}) {
  const g = t.teen!
  const over = t.winners.length > 0
  const next = skip ?? (() => play(playText(options(t)[0]!)))
  const names = t.winners.map(who).join(' & ')
  return (
    <div className="teen-scrim">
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
            : solo || skip || t.current === seat ? <Button className="w-full" disabled={busy && !solo} onClick={next}>Deal next hand</Button>
              : <p className="text-center text-sm">Waiting for {who(t.current)} to deal</p>}
        </div>
        <div className="-mb-2 flex justify-center gap-4 pt-1 text-sm font-semibold text-brand-700">
          <button type="button" className="min-h-11 px-3" onClick={() => open('menu')}>Menu</button>
          {chat !== undefined && <button type="button" className="min-h-11 px-3" onClick={() => open('chat')}>Game chat{chat > 0 && ` · ${chat} new`}</button>}
        </div>
      </div>
    </div>
  )
}
