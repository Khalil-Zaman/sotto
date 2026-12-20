import { describe, expect, it } from 'vitest'
import { generateIdentity, type Identity } from '../crypto/identity'
import { applyPlay, cardInvite, cardKinds, count, deal, dealText, joinText, options, playText, replayCards, seedShare } from './cards'

const people = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map(n => [n, generateIdentity()])) as Record<string, Identity>
const pub = (n: string) => people[n]!.publicKey
const share = (n: string, round: string) => seedShare(people[n]!, round)

describe.each(cardKinds)('%s', kind => {
  it.each([3, 4, 5])('plays complete deals with %i seats', n => {
    for (let seed = 0; seed < 5; seed++) {
      const t = deal(kind, n, String(seed))
      expect(t.seats.reduce((total, s) => total + count(s), 0) + t.stock.length + t.pile.length).toBe(52)
      for (let i = 0; i < 1200 && !t.winners.length; i++) {
        const actions = options(t)
        const choice = actions[(seed * 7 + i * 31) % actions.length]!
        expect(applyPlay(t, playText(choice))).toBe(true)
        const cards = [...t.seats.flatMap(s => [...s.hand, ...s.up, ...s.down]), ...t.stock, ...t.pile]
        expect(new Set(cards).size).toBe(cards.length)
      }
      expect(t.winners.length).toBeGreaterThan(0)
      expect(options(t)).toEqual([])
      if (kind !== 'eights') expect(new Set(t.out).size).toBe(n)
    }
  })
  it('checks seats, host, turn, parent and ownership on replay', () => {
    const log = [{ id: '0', from: pub('a'), text: cardInvite(kind), replyTo: undefined as {id: string} | undefined }]
    const add = (from: string, text: string, parent: string) => log.push({ id: String(log.length), from: pub(from), text, replyTo: {id: parent} })
    const get = () => replayCards(log).rounds.get('0')!
    add('a', joinText(share('a', '0')), '0')
    add('b', joinText(share('b', '0')), '0')
    add('a', dealText(['2'], share('a', '0')), '2')
    add('c', joinText(share('c', '0')), '0')
    add('c', dealText(['2', '4'], share('c', '0')), '4')
    expect(get().table).toBeUndefined()
    add('a', dealText(['2', '4'], share('a', '0')), '4')
    const r = get()
    const player = Object.keys(people).find(n => pub(n) === r.players[r.table!.current])!
    const text = playText(options(r.table!)[0]!)
    add('d', joinText(share('d', '0')), '0')
    add('d', text, '6')
    add(player, '🎲 Played 3♣ 5♣', '6')
    add(player, text, '4')
    expect(get()).toEqual(r)
    add(player, text, '6')
    add(player, text, '6')
    expect(get().moves).toEqual(['2', '4', '6', '11'])
  })
})

it('keeps the same seats and hands after a delayed join sorts before the deal', () => {
  const invite = { id: 'start', from: pub('a'), text: cardInvite('eights') }
  const join = (n: string) => ({ id: n, from: pub(n), text: joinText(share(n, 'start')), replyTo: { id: invite.id } })
  const start = { id: 'deal', from: pub('a'), text: dealText(['b', 'c'], share('a', 'start')), replyTo: { id: 'c' } }
  const before = replayCards([invite, join('b'), join('c'), start])
  const after = replayCards([invite, ...['d','e','f','b','c'].map(join), start])
  expect(after.rounds).toEqual(before.rounds)
  expect(replayCards([invite, join('d'), join('c'), start]).rounds.get('start')?.table).toBeUndefined()
})

describe('fair dealing', () => {
  const invite = { id: 'round', from: pub('a'), text: cardInvite('eights') }
  const join = (n: string, text = joinText(share(n, 'round'))) => ({ id: n, from: pub(n), text, replyTo: { id: 'round' } })
  const dealt = (id: string, seed = share('a', 'round')) =>
    replayCards([invite, join('b'), join('c'), { id, from: pub('a'), text: dealText(['b', 'c'], seed), replyTo: { id: 'c' } }])
      .rounds.get('round')!.table

  it('gives the same deal whatever ID the deal message gets', () => {
    const first = dealt('deal-1')
    expect(first).toBeDefined()
    for (const id of ['deal-2', 'deal-3', 'x']) expect(dealt(id)).toEqual(first)
  })

  it('depends on every player, so a different seat changes the deal', () => {
    const other = replayCards([invite, join('b'), join('d'),
      { id: 'deal', from: pub('a'), text: dealText(['b', 'd'], share('a', 'round')), replyTo: { id: 'd' } }]).rounds.get('round')!.table
    expect(other!.seats).not.toEqual(dealt('deal')!.seats)
  })

  it('rejects forged, copied or wrong-round seed shares', () => {
    expect(dealt('deal', share('b', 'round'))).toBeUndefined()
    expect(dealt('deal', share('a', 'other'))).toBeUndefined()
    const copied = replayCards([invite, join('b'), join('c', joinText(share('b', 'round')))]).rounds.get('round')!
    expect(copied.players).toEqual([pub('a'), pub('b')])
    expect(replayCards([invite, join('b', '🎲 Joined the table')]).rounds.get('round')!.players).toEqual([pub('a')])
  })

  it('reproduces a Crazy Eights reshuffle recorded with the old app', () => {
    const t = deal('eights', 3, 'fixed')
    t.stock = []
    t.pile = [0, 1, 2, 3, 5]
    t.suit = 0
    t.seats[0]!.hand = [50]
    expect(applyPlay(t, '🎲 Drew a card', 'old-draw')).toBe(true)
    // Recorded from fd4b76d, which seeded the recycle with the draw message ID.
    expect(t.stock).toEqual([0, 3, 2])
    expect(t.seats[0]!.hand).toEqual([50, 1])
  })

  it('reshuffles the discard pile the same way on every device', () => {
    const run = () => {
      const t = deal('eights', 3, 'fixed')
      t.stock = []
      t.pile = [0, 1, 2, 3, 5]
      t.suit = 0
      t.seats[t.current]!.hand = [50]
      expect(applyPlay(t, '🎲 Drew a card')).toBe(true)
      return t
    }
    expect(run()).toEqual(run())
    expect(run().shuffles).toBe(1)
  })
})

it('makes suit choice mandatory for an eight and honours the selected suit', () => {
  const t = deal('eights', 3, 'wild')
  t.seats[0]!.hand = [20, 1]
  t.seats[1]!.hand = [0, 3]
  expect(applyPlay(t, '🎲 Played 8♣')).toBe(false)
  expect(applyPlay(t, '🎲 Played 8♣ · chose ♠')).toBe(true)
  expect(options(t).map(playText)).toEqual(['🎲 Played 3♠'])
})

it('requires a higher matching pair, then resets the lead after passes', () => {
  const t = deal('presidents', 3, 'pairs')
  t.current = 0
  t.seats[0]!.hand = [4, 5, 10]
  t.seats[1]!.hand = [0, 1, 8, 9]
  expect(applyPlay(t, '🎲 Played 4♣ 4♦')).toBe(true)
  expect(options(t).map(playText)).toEqual(['🎲 Played 5♣ 5♦', '🎲 Passed'])
  applyPlay(t, '🎲 Passed')
  applyPlay(t, '🎲 Passed')
  expect(t.current).toBe(0)
  expect(t.pile).toEqual([])
  expect(t.passed).toEqual([])
})

it('burns on tens and moves a failed blind flip into the hand with the pile', () => {
  const t = deal('palace', 3, 'burn')
  t.stock = []
  t.seats[0] = { hand: [28, 44], up: [], down: [0] }
  t.seats[1] = { hand: [], up: [], down: [1] }
  expect(applyPlay(t, '🎲 Played 10♣')).toBe(true)
  expect(t.current).toBe(0)
  expect(t.pile).toEqual([])
  applyPlay(t, '🎲 Played A♣')
  applyPlay(t, '🎲 Flipped card 1')
  expect(t.seats[1]!.hand).toEqual([1, 44])
  expect(t.pile).toEqual([])
})

describe.each(cardKinds)('pre-upgrade %s', kind => {
  const invite = { id: 'round', from: pub('a'), text: kind === 'palace' ? '🎲 Shithead · Join the table' : cardInvite(kind) }
  const join = (id: string) => ({ id, from: pub(id), text: '🎲 Joined the table', replyTo: { id: 'round' } })
  const start = { id: 'deal', from: pub('a'), text: '🎲 Dealt cards for 3 · Seats b c', replyTo: { id: 'c' } }

  it('rebuilds the original hands and continues after an existing move', () => {
    const t = deal(kind, 3, start.id)
    const players = ['a', 'b', 'c'].map(pub)
    const log: Parameters<typeof replayCards>[0] = [invite, join('b'), join('c'), start]
    for (let i = 0; i < 2; i++) {
      const id = 'move-' + i
      const text = playText(options(t)[0]!)
      log.push({ id, from: players[t.current]!, text, replyTo: { id: log.at(-1)!.id } })
      expect(applyPlay(t, text, id)).toBe(true)
      const { rounds, byMessage } = replayCards(log)
      const r = rounds.get(invite.id)!
      expect(r.players).toEqual(players)
      expect(r.table).toEqual(t)
      expect(r.legacyDeal).toBe(true)
      expect(byMessage.get('b')).toBe(r)
      expect(r.moves.at(-1)).toBe(id)
    }
  })

  it('never mixes old joins with signed deals or signed joins with old deals', () => {
    const signed = { ...join('c'), text: joinText(share('c', invite.id)) }
    const current = { ...start, text: dealText(['b', 'c'], share('a', invite.id)) }
    for (const deal of [current, start]) {
      expect(replayCards([invite, join('b'), signed, deal]).rounds.get(invite.id)?.table).toBeUndefined()
    }
  })
})
