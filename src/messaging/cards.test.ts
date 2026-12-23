import { describe, expect, it } from 'vitest'
import { generateIdentity, type Identity } from '../crypto/identity'
import { applyPlay, cardGames, cardInvite, cardKinds, count, deal, dealText, joinText, meldOf, displayMove, handDone, isLudo, options, playText, points, replayCards, seedShare, startText, teenAt, teenTarget, trickWinner } from './cards'

const people = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map(n => [n, generateIdentity()])) as Record<string, Identity>
const pub = (n: string) => people[n]!.publicKey
const share = (n: string, round: string) => seedShare(people[n]!, round)

/** Small seeded generator, so a failing game can be replayed. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

describe.each(cardKinds.filter(k => !isLudo(k)))('%s', kind => {
  it.each([3, 4, 5].filter(n => n <= cardGames[kind].max))('plays complete deals with %i seats', n => {
    for (let seed = 0; seed < 5; seed++) {
      const t = deal(kind, n, String(seed))
      const next = random(seed)
      expect(t.seats.reduce((total, s) => total + count(s), 0) + t.stock.length + t.pile.length).toBe(kind === 'teen' ? 30 : 52)
      for (let i = 0; i < 1200 && !t.winners.length; i++) {
        const actions = options(t)
        const choice = actions[kind === 'rummy' ? Math.floor(next() * actions.length) : (seed * 7 + i * 31) % actions.length]!
        expect(applyPlay(t, playText(choice))).toBe(true)
        const cards = [...t.seats.flatMap(s => [...s.hand, ...s.up, ...s.down]), ...t.stock, ...t.pile, ...(t.melds ?? []).flat()]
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
    if (kind !== 'rummy') add('a', dealText(['2'], share('a', '0')), '2')
    else add('a', dealText(['2'], share('b', '0')), '2')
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

describe('rummy', () => {
  // Suits run ♣♦♥♠ within each rank, from 3 up to K, A, 2.
  const card = (name: string) => ['3','4','5','6','7','8','9','10','J','Q','K','A','2'].indexOf(name.slice(0, -1)) * 4 + '♣♦♥♠'.indexOf(name.at(-1)!)
  const cards = (names: string) => names.split(' ').map(card)
  const table = (hands: string[], discard = '9♦') => {
    const t = deal('rummy', hands.length, 'fixed')
    hands.forEach((h, i) => { t.seats[i]!.hand = cards(h) })
    t.pile = cards(discard)
    t.current = 0
    return t
  }

  it('deals to two players, with every card accounted for in any game', () => {
    for (let seed = 0; seed < 40; seed++) {
      const n = 2 + seed % 4
      const t = deal('rummy', n, String(seed))
      const next = random(seed)
      expect(t.seats.map(s => s.hand.length)).toEqual(Array(n).fill(n === 2 ? 10 : n === 5 ? 6 : 7))
      for (let i = 0; i < 1500 && !t.winners.length; i++) {
        const plays = options(t)
        expect(new Set(plays.map(playText)).size).toBe(plays.length)
        expect(applyPlay(t, playText(plays[Math.floor(next() * plays.length)]!))).toBe(true)
        const all = [...t.seats.flatMap(s => s.hand), ...t.stock, ...t.pile, ...t.melds!.flat()]
        expect(all.length).toBe(52)
        expect(new Set(all).size).toBe(52)
        for (const m of t.melds!) expect(meldOf(m)).toEqual(m)
      }
      expect(t.winners.length).toBeGreaterThan(0)
    }
  })

  it('knows sets and runs, with aces low or high but never both', () => {
    for (const ok of ['7♣ 7♦ 7♥', '7♣ 7♦ 7♥ 7♠', 'A♣ 2♣ 3♣', 'Q♥ K♥ A♥', '2♠ 3♠ 4♠ 5♠', '10♦ J♦ Q♦']) expect(meldOf(cards(ok).reverse())?.length).toBe(ok.split(' ').length)
    for (const bad of ['7♣ 7♦', 'K♣ A♣ 2♣', '3♣ 4♣ 5♦', '3♣ 4♣ 6♣', '7♣ 7♦ 8♦']) expect(meldOf(cards(bad))).toBeUndefined()
    expect(points(cards('A♣ 2♦ 10♥ J♠ Q♠ K♠'))).toBe(43)
  })

  it('makes you draw first, lay down, add, then discard to pass the turn', () => {
    const t = table(['5♣ 6♣ 7♣ K♦ 2♥', '8♣ 3♦ 4♦'])
    for (const early of ['🎲 Discarded K♦', '🎲 Laid down 5♣ 6♣ 7♣']) expect(applyPlay(t, early)).toBe(false)
    expect(applyPlay(t, '🎲 Took 9♦')).toBe(true)
    expect(applyPlay(t, '🎲 Drew a card')).toBe(false)
    expect(applyPlay(t, '🎲 Discarded 9♦')).toBe(false)
    expect(applyPlay(t, '🎲 Laid down 5♣ 6♣ K♦')).toBe(false)
    expect(applyPlay(t, '🎲 Laid down 5♣ 6♣ 7♣')).toBe(true)
    expect(t.current).toBe(0)
    expect(applyPlay(t, '🎲 Discarded K♦')).toBe(true)
    expect(t.current).toBe(1)
    t.stock.push(card('4♣'))
    t.seats[1]!.hand = cards('8♣ 3♦')
    expect(applyPlay(t, '🎲 Drew a card')).toBe(true)
    expect(applyPlay(t, '🎲 Added 3♦ to 5♣ 6♣ 7♣')).toBe(false)
    expect(applyPlay(t, '🎲 Added 8♣ to 5♣ 6♣ 7♣')).toBe(true)
    expect(applyPlay(t, '🎲 Added 4♣ to 5♣ 6♣ 7♣ 8♣')).toBe(true)
    expect(t.melds).toEqual([cards('4♣ 5♣ 6♣ 7♣ 8♣')])
    expect(applyPlay(t, '🎲 Discarded 3♦')).toBe(true)
    expect(t.winners).toEqual([1])
    expect(t.out).toEqual([1, 0])
    expect(options(t)).toEqual([])
  })

  it('wins by laying down everything, and ends on points when the deck keeps running out', () => {
    const out = table(['5♣ 6♣', '8♠ 3♦'], '7♣')
    applyPlay(out, '🎲 Took 7♣')
    expect(applyPlay(out, '🎲 Laid down 5♣ 6♣ 7♣')).toBe(true)
    expect(out.winners).toEqual([0])
    const stuck = table(['K♣ Q♦', 'A♠ 2♦'])
    stuck.stock = []
    stuck.shuffles = 2
    expect(applyPlay(stuck, '🎲 Drew a card')).toBe(true)
    expect(stuck.winners).toEqual([1])
  })
})

describe('teen do paanch', () => {
  it('has the computer as the third player when two people ask for it', () => {
    const [a, b] = [generateIdentity(), generateIdentity()]
    const log: { id: string; from: string; text: string; replyTo?: { id: string } }[] = [{ id: '0', from: a.publicKey, text: cardInvite('teen') }]
    const add = (from: typeof a, text: string, parent: string) => { log.push({ id: String(log.length), from: from.publicKey, text, replyTo: { id: parent } }); return String(log.length - 1) }
    const round = () => replayCards(log).rounds.get('0')!
    add(b, joinText(seedShare(b, '0')), '0')
    const mine = seedShare(a, '0')
    add(b, startText(['1'], seedShare(b, '0'), 1), '1') // not the host
    add(a, startText(['1'], mine, 0), '1') // nobody in the third seat
    add(a, startText(['1'], mine, 2), '1') // four seats
    expect(round().table).toBeUndefined()
    let tip = add(a, startText(['1'], mine, 1), '1')
    expect(displayMove(log.at(-1)!.text)).toBe('🎲 Started for 3')
    expect(round().players).toEqual([a.publicKey, b.publicKey, 'bot1'])
    for (let i = 0; !round().table!.winners.length; i++) {
      const r = round()
      const t = r.table!
      expect(t.current).toBeLessThan(2) // it never waits for the computer
      tip = add(t.current ? b : a, playText(options(t)[i % options(t).length]!), tip)
      expect(round().moves).toHaveLength(r.moves.length + 1)
    }
    const t = round().table!
    expect(t.teen!.totals.reduce((x, y) => x + y)).toBe(30)
    expect(t.teen!.log.filter(p => p.startsWith('🎲 Played') || /♣|♦|♥|♠/.test(p)).length).toBeGreaterThanOrEqual(90)
    // Every step can be shown again, one card at a time.
    for (let n = 1; n <= t.teen!.log.length; n++) {
      const [was, now] = [teenAt(t, n - 1), teenAt(t, n)]
      expect(now.teen!.log).toHaveLength(n)
      expect(was.current === 2 || log.some(m => m.text === now.teen!.log.at(-1))).toBe(true)
    }
    expect({ ...teenAt(t, t.teen!.log.length), by: 0, last: '' }).toEqual({ ...t, by: 0, last: '' })
  })

  const card = (name: string) => ['3','4','5','6','7','8','9','10','J','Q','K','A','2'].indexOf(name.slice(0, -1)) * 4 + '♣♦♥♠'.indexOf(name.at(-1)!)
  const cards = (names: string) => names.split(' ').map(card)
  const act = (t: ReturnType<typeof deal>, text: string) => expect(applyPlay(t, '🎲 ' + text), text).toBe(true)

  it('uses 30 cards, and the player who needs five picks trumps from five cards', () => {
    const t = deal('teen', 3, 'x')
    expect(() => deal('teen', 4, 'x')).toThrow()
    const all = [...t.seats.flatMap(s => s.hand), ...t.stock]
    expect(new Set(all).size).toBe(30)
    expect(all.filter(c => c < card('8♣')).sort()).toEqual(cards('7♥ 7♠'))
    expect(t.seats.map(s => s.hand.length)).toEqual([5, 5, 5])
    expect(t.current).toBe(1)
    act(t, 'Chose ♥ as trumps')
    expect(t.seats.map(s => s.hand.length)).toEqual([10, 10, 10])
    expect(t.current).toBe(1)
    for (const seat of [0, 1, 2]) expect([0, 1, 2].map(h => teenTarget(h, seat)).sort()).toEqual([2, 3, 5])
  })

  it('makes players follow suit, and gives the trick to the highest trump', () => {
    const t = deal('teen', 3, 'x')
    act(t, 'Chose ♥ as trumps')
    t.seats[1]!.hand = cards('9♠ 8♣')
    t.seats[2]!.hand = cards('A♠ A♥')
    t.seats[0]!.hand = cards('7♥ K♣')
    act(t, 'Played 9♠')
    expect(options(t).map(playText)).toEqual(['🎲 Played A♠'])
    act(t, 'Played A♠')
    expect(options(t)).toHaveLength(2)
    act(t, 'Played 7♥')
    expect([t.current, t.teen!.tricks]).toEqual([0, [1, 0, 0]])
    act(t, 'Played K♣') // leads the next trick, which clears the last
    expect(t.pile).toEqual(cards('K♣'))
    expect(trickWinner(cards('8♦ A♣ 9♦'), 3)).toBe(2)
  })

  it('takes a card for each extra trick from whoever fell short, once', () => {
    const t = deal('teen', 3, 'x')
    act(t, 'Chose ♠ as trumps')
    for (const s of t.seats) s.hand = []
    t.teen!.tricks = [4, 3, 3] // needed 2, 5, 3
    expect(handDone(t)).toBe(true)
    t.current = 1
    act(t, 'Dealt hand 2')
    expect(t.current).toBe(2) // the deal moved on, so now this seat needs five
    act(t, 'Chose ♣ as trumps')
    for (let i = 0; i < 2; i++) {
      expect(t.current).toBe(0)
      expect([t.seats[0]!.hand.length, t.seats[1]!.hand.length]).toEqual([11, 9])
      expect(t.seats[0]!.hand).toContain(t.drawn)
      const text = playText(options(t)[0]!)
      expect(displayMove(text)).toBe('🎲 Gave back a card')
      expect(applyPlay(t, text)).toBe(true)
    }
    expect(t.seats.map(s => s.hand.length)).toEqual([10, 10, 10])
    expect(t.current).toBe(2)
    expect(t.drawn).toBeUndefined()
  })

  it('always shares out thirty tricks over three hands', () => {
    for (let seed = 0; seed < 30; seed++) {
      const t = deal('teen', 3, String(seed))
      const next = random(seed)
      while (!t.winners.length) {
        const plays = options(t)
        applyPlay(t, playText(plays[Math.floor(next() * plays.length)]!))
      }
      const { totals } = t.teen!
      expect(totals.reduce((a, b) => a + b)).toBe(30)
      expect(t.winners.every(w => totals[w] === Math.max(...totals))).toBe(true)
    }
  })
})
