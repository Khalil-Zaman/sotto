import { useState } from 'react'
import {
  burnOnPickup, cardGames, count, dealText, face, isLudo, joinText, options, playText, rank, source, suits,
  meldOf, points, type CardRound, type Table,
} from '../../messaging/cards'
import { gameStatus } from '../../messaging/games'
import { Button } from './common'
import { LudoTable } from './LudoTable'
import { TeenTable, type Face, type TableExtras } from './TeenTable'

type Name = (pub: string) => string


export function CardTable({ round: r, self, name, busy, send, seed, avatar, again, againLabel, solo, menu, chat, invite }: {
  round: CardRound
  self: string
  name: Name
  busy: boolean
  send: (text: string, parent: string) => void | Promise<boolean>
  seed: (round: string) => string
  avatar?: (pub: string) => Face
  /** Start another game */
  again?: () => void
  againLabel?: string
  solo?: boolean
} & TableExtras) {
  if (isLudo(r.kind)) return <LudoTable key={r.id} round={r} self={self} name={name} busy={busy} send={send} seed={seed} avatar={avatar} again={again} againLabel={againLabel} solo={solo} />
  if (r.kind === 'teen') return <TeenTable key={r.id} menu={menu} chat={chat} invite={invite} round={r} self={self} name={name} busy={busy} send={send} seed={seed} avatar={avatar} again={again} againLabel={againLabel} solo={solo} />
  const t = r.table
  const seat = r.players.indexOf(self)
  const tip = r.moves.at(-1) ?? r.id
  const done = !!t?.winners.length
  const need = cardGames[r.kind].min - r.players.length
  return (
    <>
      <p role="status" className="mb-2 text-center font-bold">{gameStatus(r, self, name)}</p>
      {r.needsRejoin && <p className="mb-2 text-center text-xs">If you joined before updating Sotto, join again to contribute to the shuffle.</p>}
      {r.legacyDeal && <p className="mb-2 text-center text-xs">Resumed with the original shuffle. New tables use player contributions.</p>}
      <div className="rounded-2xl bg-[#104c44] p-3 text-white shadow-inner">
        <div className="flex flex-wrap justify-center gap-x-4 gap-y-2">
          {r.players.map((pub, i) => {
            const s = t?.seats[i]
            const position = t?.out.indexOf(i) ?? -1
            return (
              <div key={pub} className="max-w-32 text-center text-xs">
                <div className="truncate font-semibold">
                  {t?.current === i && !done && <span className="text-amber-300">● </span>}{name(pub)}
                </div>
                <span className="text-teal-100">
                  {!t ? i ? 'Seated' : 'Host' : position >= 0 ? '#' + (position + 1) :
                    t.passed.includes(i) ? 'Passed' : count(s!) + ' cards'}
                </span>
                {s && r.kind === 'palace' && (
                  <div className="mt-1 flex justify-center gap-0.5">
                    {s.up.map(c => <span key={c} className="rounded bg-white px-1 font-bold text-ink-900">{face(c)}</span>)}
                    {!!s.down.length && <span className="px-0.5">▧{s.down.length}</span>}
                  </div>
                )}
              </div>
            )
          })}
        </div>
        {!t ? (
          <div className="py-5 text-center">
            <div className="mb-3 flex justify-center -space-x-2" aria-hidden>
              {[44, 46, 45].map(c => <span key={c} className="first:-rotate-12 last:rotate-12"><Card c={c} /></span>)}
            </div>
            <p className="text-sm">{cardGames[r.kind].min}–{cardGames[r.kind].max} players · Host deals</p>
          </div>
        ) : done ? (
          <>
          {t.last.startsWith('The deck') && <p className="mt-3 text-center text-sm">{t.last}</p>}
          <ol className="mt-3 border-t border-white/20 pt-2">
            {[...t.out, ...t.seats.map((_, i) => i).filter(i => !t.out.includes(i)).sort((a, b) => count(t.seats[a]!) - count(t.seats[b]!))].map((i, place) => (
              <li key={i} className="flex justify-between gap-2 py-1 text-sm">
                <span className="truncate">{place + 1}. {name(r.players[i]!)}</span>
                {t.winners.includes(i) && <strong className="text-amber-200">{r.kind === 'presidents' ? 'President' : 'Winner'}</strong>}
                {r.kind === 'eights' && !t.winners.includes(i) && <span>{count(t.seats[i]!)} cards left</span>}
                {r.kind === 'rummy' && (!t.winners.includes(i) || t.last.startsWith('The deck')) && <span>{points(t.seats[i]!.hand)} points left</span>}
                {place === t.seats.length - 1 && r.kind === 'palace' && <strong>Lost</strong>}
              </li>
            ))}
          </ol>
          </>
        ) : (
          <>
            <div className="my-4 flex items-center justify-center gap-5">
              {r.kind !== 'presidents' && <span className="playing-back" aria-label="Draw pile">{t.stock.length}</span>}
              <div className="flex -space-x-2">
                {t.pile.length ? t.pile.slice(-(t.size || 1)).map(c => <Card c={c} key={c} />) :
                  <span className="grid h-16 w-14 place-items-center rounded-lg border border-dashed border-white/50 text-xs">{r.kind === 'rummy' ? 'Empty' : 'Lead'}</span>}
              </div>
              <span className="text-center text-sm">
                {r.kind === 'rummy' ? 'Discards' : r.kind === 'eights' ? <>Suit <b className="text-xl">{suits[t.suit]}</b></> :
                  r.kind === 'presidents' ? ['Any set','Single','Pair','Triple','Four'][t.size] : t.pile.length + ' in pile'}
              </span>
            </div>
            <p className="text-center text-sm text-teal-100">{t.by !== undefined && !t.last.startsWith('The deck') && <b>{name(r.players[t.by]!)} · </b>}{t.last}</p>
            {r.kind === 'rummy' && seat < 0 && <Melds t={t} />}
          </>
        )}
      </div>
      {!t ? (
        <div className="mt-3">
          {seat === 0 ? (
            <Button className="w-full" disabled={busy || r.players.length < cardGames[r.kind].min}
              onClick={() => send(dealText(r.moves, seed(r.id)), tip)}>Deal cards</Button>
          ) : seat < 0 && r.players.length < cardGames[r.kind].max ? (
            <Button className="w-full" disabled={busy} onClick={() => send(joinText(seed(r.id)), r.id)}>Join table</Button>
          ) : <p className="text-center text-sm">{seat < 0 ? 'Table full · Watching' : need > 0 ? `Waiting for ${need} more to join` : `Waiting for ${name(r.players[0]!)} to deal`}</p>}
          <p className="mt-3 text-xs text-slate-600 dark:text-slate-300">
            Play with friends you trust. Every seated player contributes to the shuffle. Hands are hidden on screen, but anyone with the chat history can reconstruct them.
          </p>
        </div>
      ) : !done && (
        seat < 0 ? <p className="mt-3 text-center">Watching this round</p> :
        t.out.includes(seat) ? <p className="mt-3 text-center">You finished #{t.out.indexOf(seat) + 1}</p> :
        r.kind === 'rummy' ? <RummyHand key={tip} t={t} seat={seat} busy={busy} submit={text => send(text, tip)} /> :
        <Hand key={tip} t={t} seat={seat} busy={busy} submit={text => send(text, tip)} />
      )}
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer py-1 font-semibold">House rules</summary>
        <p className="leading-relaxed">{cardGames[r.kind].rules}</p>
      </details>
    </>
  )
}

function Card({ c }: { c: number }) {
  return <span className={`playing-card ${[1, 2].includes(c % 4) ? 'text-rose-700' : 'text-ink-900'}`}>
    <span>{face(c).slice(0, -1)}</span><span className="text-2xl leading-none">{suits[c % 4]}</span>
  </span>
}

function Melds({ t, picked, add }: { t: Table; picked?: number; add?: (to: number[]) => void }) {
  if (!t.melds!.length) return null
  return (
    <div aria-label="On the table" role="group" className="mt-3 flex flex-wrap justify-center gap-2">
      {t.melds!.map(meld => {
        const fits = add && picked !== undefined && !!meldOf([...meld, picked])
        const label = meld.map(face).join(' ')
        const cards = meld.map(c => (
          <span key={c} className={`rounded bg-white px-1.5 py-1 text-sm font-bold shadow ${[1, 2].includes(c % 4) ? 'text-rose-700' : 'text-ink-900'}`}>{face(c)}</span>
        ))
        return fits ? (
          <button key={label} aria-label={`Add ${face(picked)} to ${label}`} onClick={() => add(meld)}
            className="flex min-h-11 items-center gap-0.5 rounded-lg bg-brand-600 p-1.5 ring-2 ring-amber-300">{cards}</button>
        ) : <span key={label} className="flex min-h-11 items-center gap-0.5 rounded-lg bg-[#104c44] p-1.5">{cards}</span>
      })}
    </div>
  )
}

function RummyHand({ t, seat, busy, submit }: { t: Table; seat: number; busy: boolean; submit: (text: string) => void }) {
  const [picked, setPicked] = useState<number[]>([])
  const [byRank, setByRank] = useState(() => sessionStorage.getItem('sotto.rummy-sort') === 'rank')
  const active = t.current === seat && !busy
  const plays = active ? options(t) : []
  const { hand } = t.seats[seat]!
  // Two is stored above the ace, so put it back at the bottom.
  const order = (c: number) => (rank(c) + 1) % 13
  const cards = [...hand].sort((a, b) => byRank ? order(a) - order(b) || a - b : a % 4 - b % 4 || order(a) - order(b))
  const one = picked.length === 1 ? picked[0]! : undefined
  const meld = plays.find(p => p.action === 'meld' && p.cards.length === picked.length && p.cards.every(c => picked.includes(c)))
  const discard = plays.find(p => p.action === 'discard' && p.card === one)
  const pickup = plays.find(p => p.action === 'pickup')
  const drawing = active && t.drawn === undefined
  const sort = () => {
    sessionStorage.setItem('sotto.rummy-sort', byRank ? 'suit' : 'rank')
    setByRank(!byRank)
  }
  return (
    <section aria-label="Your cards" className="mt-3">
      <Melds t={t} picked={active && !drawing ? one : undefined}
        add={to => submit(playText({ action: 'add', card: one!, to }))} />
      <div className="mt-3 mb-2 flex items-center justify-between text-sm font-semibold">
        <span>Your hand · {hand.length}</span>
        <button className="min-h-11 px-2 text-brand-700 dark:text-brand-100" onClick={sort}>Sort by {byRank ? 'suit' : 'number'}</button>
      </div>
      <div className="flex flex-wrap justify-center gap-1.5 py-1">
        {cards.map(c => (
          <button key={c} aria-label={face(c)} aria-pressed={picked.includes(c)} disabled={!active || drawing}
            className={`rounded-lg transition-transform ${active ? '' : 'opacity-60'} aria-pressed:-translate-y-1 aria-pressed:ring-2 aria-pressed:ring-brand-500 ${c === t.drawn && t.current === seat ? 'ring-2 ring-amber-400' : ''}`}
            onClick={() => setPicked(picked.includes(c) ? picked.filter(x => x !== c) : [...picked, c])}><Card c={c} /></button>
        ))}
      </div>
      {drawing ? (
        <div className="mt-3 flex gap-2">
          <Button className="flex-1" onClick={() => submit(playText({ action: 'draw' }))}>Draw from deck</Button>
          {pickup?.action === 'pickup' && <Button className="flex-1" variant="secondary" onClick={() => submit(playText(pickup))}>Take {face(pickup.card)}</Button>}
        </div>
      ) : active && <>
        <div className="mt-3 flex gap-2">
          <Button className="flex-1" variant={meld ? 'primary' : 'secondary'} disabled={!meld} onClick={() => submit(playText(meld!))}>Lay down</Button>
          <Button className="flex-1" variant={discard ? 'primary' : 'secondary'} disabled={!discard} onClick={() => submit(playText(discard!))}>
            Discard{one === undefined ? '' : ' ' + face(one)}
          </Button>
        </div>
        <p className="mt-2 text-center text-xs text-slate-600 dark:text-slate-300">
          {one !== undefined && !discard ? 'You just took that card, so discard another.' :
            picked.length > 2 && !meld ? 'Those don’t go together. Pick the same number, or a run in one suit.' :
            picked.length === 2 ? 'Pick one more to lay down.' :
            'Pick three or more to lay down, or one to discard or add to the table.'}
        </p>
      </>}
    </section>
  )
}

function Hand({ t, seat, busy, submit }: { t: Table; seat: number; busy: boolean; submit: (text: string) => void }) {
  const [picked, setPicked] = useState<number[]>([])
  const mine = t.seats[seat]!
  const zone = source(mine)
  const blind = zone === mine.down
  const active = t.current === seat && !busy
  const plays = active ? options(t) : []
  const sets = plays.filter(p => p.action === 'play')
  const matching = sets.filter(p => p.cards.length === picked.length && p.cards.every(c => picked.includes(c)))
  const special = plays.find(p => p.action === 'take' || p.action === 'pass' || p.action === 'draw')
  const cards = blind ? zone : [...zone].sort((a, b) => a - b)
  const top = t.pile.at(-1)
  const named = top === undefined ? '' : face(top).slice(0, -1)
  const hint = !active || blind ? '' : t.kind === 'eights' ?
    sets.length ? `Match ${suits[t.suit]} or ${named}, or play an 8.` : 'Nothing you can play.' :
    top === undefined ? 'You lead. Play one card, or several of the same number.' :
    !sets.length ? t.kind === 'presidents' ? 'Nothing you have beats that.' : 'Nothing you can play. Take the pile.' :
    named === '2' && t.kind === 'palace' ? 'Play anything on a 2.' :
    t.kind === 'presidents' ? `Play ${t.size === 1 ? 'a card' : t.size + ' of the same number,'} higher than ${named}, or pass.` : `Play ${named} or higher, or a 2 or 10.`
  const toggle = (c: number) => {
    if (picked.includes(c)) setPicked(picked.filter(x => x !== c))
    else if (t.kind === 'eights' || !picked.length || rank(picked[0]!) !== rank(c) || picked.length === t.size) setPicked([c])
    else setPicked([...picked, c])
  }
  return (
    <section aria-label="Your cards" className="mt-3">
      <div className="mb-2 flex justify-between text-sm font-semibold">
        <span>{blind ? 'Flip blind' : zone === mine.up ? 'Face-up cards' : 'Your hand'} · {cards.length}</span>
        {active && sets.length > 0 && <span>{matching.length > 1 ? 'Choose a suit' : t.size ? 'Select ' + t.size : 'Select cards'}</span>}
      </div>
      <div className="flex flex-wrap justify-center gap-1.5 py-1">
        {cards.map((c, i) => blind ? (
          <button key={i} className="playing-back" disabled={!active} aria-label={'Flip card ' + (i + 1)}
            onClick={() => submit(playText({ action: 'flip', slot: i }))}>?</button>
        ) : (
          <button key={c} aria-label={face(c)} aria-pressed={picked.includes(c)}
            disabled={!sets.some(p => p.cards.includes(c))}
            className={`rounded-lg transition-transform aria-pressed:-translate-y-1 aria-pressed:ring-2 aria-pressed:ring-brand-500 ${active ? 'disabled:opacity-45' : 'opacity-60'}`}
            onClick={() => toggle(c)}><Card c={c} /></button>
        ))}
      </div>
      {hint && <p className="mt-2 text-center text-sm">{hint}</p>}
      {active && <div className="mt-3 flex gap-2">
        {matching.length > 1 ? matching.map(p => (
          <Button key={p.suit} className="flex-1 !text-xl" onClick={() => submit(playText(p))}>{suits[p.suit!]}</Button>
        )) : sets.length > 0 && (
          <Button className="flex-1" disabled={!matching.length} onClick={() => submit(playText(matching[0]!))}>
            Play{picked.length ? ' ' + picked.map(face).join(' ') : ''}
          </Button>
        )}
        {special && <Button className="flex-1" variant={sets.length ? 'secondary' : 'primary'} onClick={() => submit(playText(special))}>
          {special.action === 'take' ? burnOnPickup(t) ? 'Burn pile' : 'Take pile' : special.action === 'draw' ? 'Draw one' : 'Pass'}
        </Button>}
      </div>}
    </section>
  )
}
