import { describe, expect, it } from 'vitest'
import { applyPlay, cardInvite, cardKinds, count, deal, dealText, joinText, options, playText, replayCards } from './cards'

describe.each(cardKinds)('%s', kind => {
  it.each([3, 4, 5])('plays complete deals with %i seats', n => {
    for (let seed = 0; seed < 5; seed++) {
      const t = deal(kind, n, String(seed))
      expect(t.seats.reduce((total, s) => total + count(s), 0) + t.stock.length + t.pile.length).toBe(52)
      for (let i = 0; i < 1200 && !t.winners.length; i++) {
        const actions = options(t)
        const choice = actions[(seed * 7 + i * 31) % actions.length]!
        expect(applyPlay(t, playText(choice), String(i))).toBe(true)
        const cards = [...t.seats.flatMap(s => [...s.hand, ...s.up, ...s.down]), ...t.stock, ...t.pile]
        expect(new Set(cards).size).toBe(cards.length)
      }
      expect(t.winners.length).toBeGreaterThan(0)
      expect(options(t)).toEqual([])
      if (kind !== 'eights') expect(new Set(t.out).size).toBe(n)
    }
  })
  it('checks seats, host, turn, parent and ownership on replay', () => {
    const log = [{ id: '0', from: 'a', text: cardInvite(kind), replyTo: undefined as {id: string} | undefined }]
    const add = (from: string, text: string, parent: string) => log.push({ id: String(log.length), from, text, replyTo: {id: parent} })
    const get = () => replayCards(log).rounds.get('0')!
    add('a', joinText, '0')
    add('b', joinText, '0')
    add('a', dealText(['2']), '2')
    add('c', joinText, '0')
    add('c', dealText(['2', '4']), '4')
    expect(get().table).toBeUndefined()
    add('a', dealText(['2', '4']), '4')
    const r = get()
    const player = r.players[r.table!.current]!
    const text = playText(options(r.table!)[0]!)
    add('d', joinText, '0')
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
  const invite = { id: 'start', from: 'a', text: cardInvite('eights') }
  const join = (id: string) => ({ id, from: id, text: joinText, replyTo: { id: invite.id } })
  const start = { id: 'deal', from: 'a', text: dealText(['b', 'c']), replyTo: { id: 'c' } }
  const before = replayCards([invite, join('b'), join('c'), start])
  const after = replayCards([invite, ...['d','e','f','b','c'].map(join), start])
  expect(after.rounds).toEqual(before.rounds)
  expect(replayCards([invite, join('d'), join('c'), start]).rounds.get('start')?.table).toBeUndefined()
})

it('makes suit choice mandatory for an eight and honours the selected suit', () => {
  const t = deal('eights', 3, 'wild')
  t.seats[0]!.hand = [20, 1]
  t.seats[1]!.hand = [0, 3]
  expect(applyPlay(t, '🎲 Played 8♣', '1')).toBe(false)
  expect(applyPlay(t, '🎲 Played 8♣ · chose ♠', '2')).toBe(true)
  expect(options(t).map(playText)).toEqual(['🎲 Played 3♠'])
})

it('requires a higher matching pair, then resets the lead after passes', () => {
  const t = deal('presidents', 3, 'pairs')
  t.current = 0
  t.seats[0]!.hand = [4, 5, 10]
  t.seats[1]!.hand = [0, 1, 8, 9]
  expect(applyPlay(t, '🎲 Played 4♣ 4♦', '1')).toBe(true)
  expect(options(t).map(playText)).toEqual(['🎲 Played 5♣ 5♦', '🎲 Passed'])
  applyPlay(t, '🎲 Passed', '2')
  applyPlay(t, '🎲 Passed', '3')
  expect(t.current).toBe(0)
  expect(t.pile).toEqual([])
  expect(t.passed).toEqual([])
})

it('burns on tens and moves a failed blind flip into the hand with the pile', () => {
  const t = deal('palace', 3, 'burn')
  t.stock = []
  t.seats[0] = { hand: [28, 44], up: [], down: [0] }
  t.seats[1] = { hand: [], up: [], down: [1] }
  expect(applyPlay(t, '🎲 Played 10♣', '1')).toBe(true)
  expect(t.current).toBe(0)
  expect(t.pile).toEqual([])
  applyPlay(t, '🎲 Played A♣', '2')
  applyPlay(t, '🎲 Flipped card 1', '3')
  expect(t.seats[1]!.hand).toEqual([1, 44])
  expect(t.pile).toEqual([])
})
