import { useState } from 'react'
import {
  burnOnPickup, cardGames, count, dealText, face, joinText, options, playText, rank, source, suits,
  type CardRound, type Table,
} from '../../messaging/cards'
import { Button } from './common'

type Name = (pub: string) => string

export function tableStatus(r: CardRound, self: string, name: Name) {
  const t = r.table
  if (!t) return r.players.length + ' of 5 seats · ' + (r.players.length < 3 ? 'Need ' + (3 - r.players.length) + ' more' : 'Ready to deal')
  if (t.winners.length) {
    const names = t.winners.map(i => name(r.players[i]!)).join(' & ')
    return names + (t.winners.length > 1 ? ' tied' : ' won!')
  }
  const next = r.players[t.current]!
  return next === self ? 'Your turn' : 'Waiting for ' + name(next)
}

export function CardTable({ round: r, self, name, busy, send }: {
  round: CardRound
  self: string
  name: Name
  busy: boolean
  send: (text: string, parent: string) => void
}) {
  const t = r.table
  const seat = r.players.indexOf(self)
  const tip = r.moves.at(-1) ?? r.id
  const done = !!t?.winners.length
  return (
    <>
      <p role="status" className="mb-2 text-center font-bold">{tableStatus(r, self, name)}</p>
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
            <p className="text-sm">3–5 players · Host deals</p>
          </div>
        ) : done ? (
          <ol className="mt-3 border-t border-white/20 pt-2">
            {t.out.map((i, place) => (
              <li key={i} className="flex justify-between gap-2 py-1 text-sm">
                <span className="truncate">{place + 1}. {name(r.players[i]!)}</span>
                {place === 0 && <strong className="text-amber-200">{r.kind === 'presidents' ? 'President' : 'Winner'}</strong>}
                {place === t.seats.length - 1 && r.kind === 'palace' && <strong>Shithead</strong>}
              </li>
            ))}
          </ol>
        ) : (
          <>
            <div className="my-4 flex items-center justify-center gap-5">
              {r.kind !== 'presidents' && <span className="playing-back" aria-label="Draw pile">{t.stock.length}</span>}
              <div className="flex -space-x-2">
                {t.pile.length ? t.pile.slice(-(t.size || 1)).map(c => <Card c={c} key={c} />) :
                  <span className="grid h-16 w-14 place-items-center rounded-lg border border-dashed border-white/50 text-xs">Lead</span>}
              </div>
              <span className="text-center text-sm">
                {r.kind === 'eights' ? <>Suit <b className="text-xl">{suits[t.suit]}</b></> :
                  r.kind === 'presidents' ? ['Any set','Single','Pair','Triple','Four'][t.size] : t.pile.length + ' in pile'}
              </span>
            </div>
            <p className="text-center text-sm text-teal-100">{t.last}</p>
          </>
        )}
      </div>
      {!t ? (
        <div className="mt-3">
          {seat === 0 ? (
            <Button className="w-full" disabled={busy || r.players.length < 3}
              onClick={() => send(dealText(r.moves), tip)}>Deal cards</Button>
          ) : seat < 0 && r.players.length < 5 ? (
            <Button className="w-full" disabled={busy} onClick={() => send(joinText, r.id)}>Join table</Button>
          ) : <p className="text-center text-sm">{seat < 0 ? 'Table full · Watching' : 'Waiting for the host to deal'}</p>}
          <p className="mt-3 text-xs text-slate-600 dark:text-slate-300">
            Play with friends you trust. Hands are hidden on screen, but anyone with the room history can reconstruct the deal.
          </p>
        </div>
      ) : !done && (
        seat < 0 ? <p className="mt-3 text-center">Watching this round</p> :
        t.out.includes(seat) ? <p className="mt-3 text-center">You finished #{t.out.indexOf(seat) + 1}</p> :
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
            className={`rounded-lg transition-transform aria-pressed:-translate-y-1 aria-pressed:ring-2 aria-pressed:ring-brand-500 ${active ? 'disabled:opacity-45' : ''}`}
            onClick={() => toggle(c)}><Card c={c} /></button>
        ))}
      </div>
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
