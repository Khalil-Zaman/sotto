import { sha256 } from '@noble/hashes/sha2.js'
import { sign, verify, type Identity } from '../crypto/identity'
import { utf8 } from '../crypto/encoding'
import { choosePiece, computers as computerSeats, HOME, homeCount, movable, rollOf, startLudo, step, type Ludo } from './ludo'
import type { MessageView } from './view'

// Ludo shares the lobby, the seats and the fair seed with the card games.
export const cardGames = {
  ludo: {
    name: 'Ludo',
    min: 2,
    max: 4,
    hint: 'Race two pieces home',
    rules: 'Two pieces each, and one starts already out. Roll a 6 to bring a piece out, then race once around the board and up your own column. A 6, a capture or getting a piece home gives another roll, but a third 6 in a row is wasted. Land on someone and they go back to the start, except on the stars and starting squares, where everyone is safe. You need the exact number to get home. First to bring every piece home wins.',
  },
  ludoClassic: {
    name: 'Classic Ludo',
    min: 2,
    max: 4,
    hint: 'Race four pieces home',
    rules: 'Four pieces each. Roll a 6 to bring a piece out, then race once around the board and up your own column. A 6, a capture or getting a piece home gives another roll, but a third 6 in a row is wasted. Land on someone and they go back to the start, except on the stars and starting squares, where everyone is safe. You need the exact number to get home. First to bring every piece home wins.',
  },
  teen: {
    name: 'Teen Do Paanch',
    min: 3,
    max: 3,
    hint: '3-2-5: win the tricks you need',
    rules: 'Three players, 30 cards: 8 up to ace in every suit, plus the 7 of hearts and the 7 of spades. The dealer needs 2 tricks, the next player needs 5 and the last needs 3. The player who needs 5 sees their first five cards, picks trumps and leads. Follow the suit that was led if you can. Otherwise play anything. The highest trump wins the trick, or the highest card of the suit led. Win more than you needed and, in the next hand, you take that many cards unseen from whoever fell short, giving one back each time. Everyone deals once. Most tricks after three hands wins.',
  },
  rummy: {
    name: 'Rummy',
    min: 2,
    max: 5,
    hint: 'Collect sets and runs, then go out',
    rules: 'Two players get 10 cards, three or four get 7, five get 6. On your turn, draw from the deck or take the top discard. Then, if you like, lay down sets (three or four of a rank) and runs (three or more in a row in one suit), or add cards to anything on the table. Discard to end your turn. An ace is low or high, but runs don’t wrap around. You can’t discard the card you just took from the discards, unless it’s your last. First to empty their hand wins. If the deck runs out a third time, the fewest points left wins: face cards 10, aces 1, the rest their number.',
  },
  palace: {
    name: 'Palace',
    min: 3,
    max: 5,
    hint: 'Empty your hand, then your table',
    rules: 'Play one or more equal cards at least as high as the top card. A 2 or a 10 goes on anything. A 2 resets the pile. A 10 or four equal ranks on top burn it and give you another turn. Draw back to three. Once your hand is empty, use your face-up cards, then flip blind. A failed flip or no legal play means taking the pile. With two players left, every third pickup burns the pile instead. Avoid finishing last.',
  },
  presidents: {
    name: 'Presidents',
    min: 3,
    max: 5,
    hint: 'Beat the set or pass',
    rules: 'Lead with a single or a set of equal ranks. Beat it with exactly as many cards of a higher rank, from 3 low to 2 high. Passing sits you out until the pile clears. The last player to beat the pile leads again, or the next player if they went out. First out is President. Each deal stands alone.',
  },
  eights: {
    name: 'Crazy Eights',
    min: 3,
    max: 5,
    hint: 'Match a suit or change it with an 8',
    rules: 'Match the top rank or the active suit. Play an 8 at any time to name a new suit. If stuck, draw one and end your turn. The pile recycles when needed. First out wins. If nobody can draw or play, the smallest hand wins. Ties share the win.',
  },
}
export type CardKind = keyof typeof cardGames
export const isLudo = (kind: string) => kind === 'ludo' || kind === 'ludoClassic'
export const cardKinds = Object.keys(cardGames) as CardKind[]
export const cardInvite = (kind: CardKind) => `🎲 ${cardGames[kind].name} · Join the table`
const legacyJoin = '🎲 Joined the table'
const joinPrefix = legacyJoin + ' · '
export const joinText = (share: string) => joinPrefix + share

// Fair dealing. Every seated player contributes an Ed25519 signature over the
// round ID. Ed25519 signatures are deterministic, so a player can't reroll
// theirs, and nobody can predict another player's without their key. The deck
// seed hashes all contributions, so neither the host nor a late joiner can
// grind message IDs for a better deal, and reshuffles are fixed by that seed.
// Hands are still computable by every member: this stops rigging, not peeking.
const seedMessage = (round: string) => utf8('sotto/v1/cards-seed\n' + round)
export const seedShare = (identity: Identity, round: string) => sign(identity, seedMessage(round))
const validShare = (pub: string, round: string, share: string | undefined) =>
  !!share && verify(pub, seedMessage(round), share)
function deckSeed(round: string, shares: string[]) {
  const digest = sha256(utf8(['sotto/v1/cards-deck', round, ...shares].join('\n')))
  return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('')
}
export const suits = ['♣', '♦', '♥', '♠']
const ranks = ['3','4','5','6','7','8','9','10','J','Q','K','A','2']
export const rank = (c: number) => Math.floor(c / 4)
export const face = (c: number) => ranks[rank(c)]! + suits[c % 4]!

export interface Seat { hand: number[]; up: number[]; down: number[] }
/** Teen Do Paanch: the hand being played, and the game so far. */
export interface Teen {
  /** 0 to 2. Its number is also the dealer's seat. */
  hand: number
  trump?: number
  tricks: number[]
  totals: number[]
  /** Cards still to change hands before play starts. */
  swaps: { to: number; from: number }[]
  /** The card each seat was given back, until play starts. */
  given: (number | undefined)[]
  /** Everything played this hand. */
  seen: number[]
  /** How many of the last seats belong to the computer. */
  bots: number
  /** Every play since the deal, the computer's included. */
  log: string[]
}
export interface Table {
  kind: CardKind
  seats: Seat[]
  stock: number[]
  pile: number[]
  current: number
  suit: number
  size: number
  leader: number
  passed: number[]
  out: number[]
  winners: number[]
  pickups: number
  last: string
  /** The seat that made the last move */
  by?: number
  seed: string
  shuffles: number
  /** Rummy: cards laid down, in order */
  melds?: number[][]
  teen?: Teen
  ludo?: Ludo
  /** Rummy: the card drawn this turn, undefined until then. Teen Do Paanch: the card just taken. */
  drawn?: number
  /** Rummy: it came from the discards */
  taken?: boolean
}

export interface CardRound {
  id: string
  kind: CardKind
  players: string[]
  moves: string[]
  table?: Table
  /** Who ended it early */
  ended?: string
  legacyDeal?: boolean
  needsRejoin?: boolean
}

export const count = (s: Seat) => s.hand.length + s.up.length + s.down.length
export const source = (s: Seat) => s.hand.length ? s.hand : s.up.length ? s.up : s.down

// A reproducible Fisher-Yates shuffle seeded by the fair deck seed. All room
// members have the same inputs. This is for friendly play, not secret dealing.
function shuffle(cards: number[], seed: string) {
  let state = 2166136261
  for (const ch of seed) state = Math.imul(state ^ ch.charCodeAt(0), 16777619)
  for (let i = cards.length - 1; i > 0; i--) {
    state = (state + 0x6d2b79f5) | 0
    let x = Math.imul(state ^ (state >>> 15), state | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    const j = Math.floor((((x ^ (x >>> 14)) >>> 0) / 4294967296) * (i + 1))
    const temp = cards[i]!
    cards[i] = cards[j]!
    cards[j] = temp
  }
}

export function deal(kind: CardKind, players: number, seed: string, bots = 0): Table {
  if (!Number.isInteger(players) || players < cardGames[kind].min || players > cardGames[kind].max) throw new Error('Unexpected number of players')
  const stock = Array.from({ length: 52 }, (_, i) => i)
  shuffle(stock, seed)
  const seats: Seat[] = Array.from({ length: players }, () => ({ hand: [], up: [], down: [] }))
  const t: Table = {
    kind, seats, stock, pile: [], current: 0, suit: 0, size: 0, leader: 0,
    passed: [], out: [], winners: [], pickups: 0, last: 'Cards dealt', seed, shuffles: 0,
  }
  if (isLudo(kind)) {
    t.stock = []
    t.last = 'Started'
    t.ludo = startLudo(players, kind === 'ludo' ? 2 : 4, bots)
  } else if (kind === 'teen') {
    t.teen = { hand: 0, tricks: [], totals: [0, 0, 0], swaps: [], given: [], seen: [], bots, log: [] }
    dealTeen(t)
  } else if (kind === 'rummy') {
    for (const s of seats) s.hand = stock.splice(0, players === 2 ? 10 : players === 5 ? 6 : 7)
    t.pile = stock.splice(0, 1)
    t.melds = []
    t.current = 1 // the player after the dealer
  } else if (kind === 'presidents') {
    for (let i = 0; stock.length; i++) seats[i % players]!.hand.push(stock.pop()!)
    t.current = seats.findIndex(s => s.hand.includes(0))
  } else if (kind === 'palace') {
    for (const s of seats) {
      s.hand = stock.splice(0, 3)
      s.up = stock.splice(0, 3)
      s.down = stock.splice(0, 3)
    }
  } else {
    for (const s of seats) s.hand = stock.splice(0, 5)
    const first = stock.splice(stock.findIndex(c => ranks[rank(c)] !== '8'), 1)[0]!
    t.pile.push(first)
    t.suit = first % 4
  }
  return t
}

export type Play =
  | { action: 'play'; cards: number[]; suit?: number }
  | { action: 'flip'; slot: number }
  | { action: 'pickup'; card: number }
  | { action: 'meld'; cards: number[] }
  | { action: 'add'; card: number; to: number[] }
  | { action: 'discard'; card: number }
  | { action: 'trump'; suit: number }
  | { action: 'give'; card: number }
  | { action: 'next'; hand: number }
  | { action: 'roll'; die: number; piece?: number }
  | { action: 'take' } | { action: 'pass' } | { action: 'draw' }

const givePrefix = '🎲 Gave back '
export function playText(p: Play) {
  switch (p.action) {
    case 'take': return '🎲 Took the pile'
    case 'pickup': return '🎲 Took ' + face(p.card)
    case 'meld': return '🎲 Laid down ' + p.cards.map(face).join(' ')
    case 'add': return '🎲 Added ' + face(p.card) + ' to ' + p.to.map(face).join(' ')
    case 'discard': return '🎲 Discarded ' + face(p.card)
    case 'trump': return '🎲 Chose ' + suits[p.suit] + ' as trumps'
    case 'give': return givePrefix + face(p.card)
    case 'roll': return `🎲 Rolled ${p.die} · ${p.piece === undefined ? 'no move' : 'piece ' + (p.piece + 1)}`
    case 'next': return '🎲 Dealt hand ' + (p.hand + 1)
    case 'pass': return '🎲 Passed'
    case 'draw': return '🎲 Drew a card'
    case 'flip': return '🎲 Flipped card ' + (p.slot + 1)
    case 'play': return '🎲 Played ' + p.cards.map(face).join(' ') + (p.suit === undefined ? '' : ' · chose ' + suits[p.suit])
  }
}

function beatsPile(t: Table, c: number) {
  const top = t.pile.at(-1)
  if (top === undefined) return true
  const value = ranks[rank(c)]
  if (t.kind === 'eights') return value === '8' || c % 4 === t.suit || rank(c) === rank(top)
  if (t.kind === 'presidents') return rank(c) > rank(top)
  return value === '2' || value === '10' || ranks[rank(top)] === '2' || rank(c) >= rank(top)
}

// ---------------------------------------------------------------- Rummy

/** 2 to 10, J 11, Q 12, K 13. Aces are 1 here and may also stand for 14. */
const pip = (c: number) => rank(c) === 12 ? 2 : rank(c) === 11 ? 1 : rank(c) + 3
export const points = (cards: number[]) => cards.reduce((sum, c) => sum + Math.min(10, pip(c)), 0)

/** The cards as a set or run in table order, or undefined if they are neither. */
export function meldOf(cards: number[]): number[] | undefined {
  if (cards.length < 3) return
  if (cards.every(c => rank(c) === rank(cards[0]!))) return [...cards].sort((a, b) => a - b)
  if (cards.some(c => c % 4 !== cards[0]! % 4)) return
  for (const ace of [1, 14]) {
    const value = (c: number) => pip(c) === 1 ? ace : pip(c)
    const run = [...cards].sort((a, b) => value(a) - value(b))
    if (run.every((c, i) => value(c) === value(run[0]!) + i)) return run
  }
}

function rummyOptions(t: Table): Play[] {
  const { hand } = t.seats[t.current]!
  if (t.drawn === undefined) {
    const top = t.pile.at(-1)
    return [{ action: 'draw' }, ...(top === undefined ? [] : [{ action: 'pickup' as const, card: top }])]
  }
  const plays: Play[] = []
  const cards = [...hand].sort((a, b) => a - b)
  for (const c of cards) {
    // Sets: this card with later ones of its rank.
    const same = cards.filter(x => rank(x) === rank(c) && x > c)
    for (let mask = 0; mask < 1 << same.length; mask++) {
      const set = [c, ...same.filter((_, i) => mask & (1 << i))]
      if (set.length >= 3) plays.push({ action: 'meld', cards: set })
    }
    // Runs starting here, one longer at a time.
    const run = [c]
    for (let v = pip(c) + 1; v <= 14; v++) {
      const next = cards.find(x => x % 4 === c % 4 && !run.includes(x) && pip(x) === (v === 14 ? 1 : v))
      if (next === undefined) break
      run.push(next)
      if (run.length >= 3) plays.push({ action: 'meld', cards: [...run] })
    }
    for (const to of t.melds!) if (meldOf([...to, c])) plays.push({ action: 'add', card: c, to })
    if (!t.taken || c !== t.drawn || cards.length === 1) plays.push({ action: 'discard', card: c })
  }
  return plays
}

/** Fewest points first. More than one winner only when the deck ran out on a tie. */
function finishRummy(t: Table) {
  const left = t.seats.map(s => points(s.hand))
  t.out = t.seats.map((_, i) => i).sort((a, b) => left[a]! - left[b]! || a - b)
  t.winners = t.out.filter(i => left[i] === left[t.out[0]!])
}

function playRummy(t: Table, p: Play, legacyMoveId?: string) {
  const { hand } = t.seats[t.current]!
  const drop = (c: number) => hand.splice(hand.indexOf(c), 1)
  if (p.action === 'draw') {
    if (!t.stock.length) {
      if (t.shuffles === 2 || t.pile.length < 2) {
        t.last = 'The deck ran out · Fewest points wins'
        return finishRummy(t)
      }
      t.stock = t.pile.splice(0, t.pile.length - 1)
      t.shuffles++
      shuffle(t.stock, legacyMoveId ?? (t.seed + ':' + t.shuffles))
    }
    t.drawn = t.stock.pop()!
    hand.push(t.drawn)
  } else if (p.action === 'pickup') {
    t.drawn = t.pile.pop()!
    t.taken = true
    hand.push(t.drawn)
  } else if (p.action === 'meld') {
    p.cards.forEach(drop)
    t.melds!.push(p.cards)
  } else if (p.action === 'add') {
    drop(p.card)
    t.melds![t.melds!.indexOf(p.to)] = meldOf([...p.to, p.card])!
  } else if (p.action === 'discard') {
    drop(p.card)
    t.pile.push(p.card)
    delete t.drawn
    delete t.taken
    if (hand.length) advance(t)
  }
  if (!hand.length) finishRummy(t)
}

// -------------------------------------------------------- Teen Do Paanch (3-2-5)

/** Tricks a seat needs. The deal moves on one seat each hand, so everyone needs 2, 5 and 3 once. */
export const teenTarget = (hand: number, seat: number) => [2, 5, 3][(seat - hand + 3) % 3]!
/** All ten tricks are played, but the next hand isn't dealt yet. */
export const handDone = (t: Table) => !!t.teen && t.teen.trump !== undefined && t.seats.every(s => !s.hand.length)
/** Which card of a trick wins, by position. */
export function trickWinner(cards: number[], trump: number) {
  const power = (c: number) => rank(c) + (c % 4 === trump ? 100 : c % 4 === cards[0]! % 4 ? 0 : -100)
  return cards.reduce((top, c, i) => power(c) > power(cards[top]!) ? i : top, 0)
}
/** A finished trick stays on the table until the next card is led. */
export const trick = (t: Table) => t.pile.length === 3 ? [] : t.pile

function dealTeen(t: Table) {
  const g = t.teen!
  // From 8 to ace, plus the 7 of hearts and the 7 of spades.
  t.stock = [18, 19, ...Array.from({ length: 28 }, (_, i) => 20 + i)]
  shuffle(t.stock, g.hand ? t.seed + ':' + g.hand : t.seed)
  for (const s of t.seats) s.hand = t.stock.splice(0, 5)
  delete g.trump
  g.tricks = [0, 0, 0]
  g.given = []
  g.seen = []
  t.pile = []
  t.current = t.leader = (g.hand + 1) % 3
}

/** Take the next card owed, unseen, or start play when nothing is owed. */
function takeOwed(t: Table) {
  const g = t.teen!
  const owed = g.swaps[0]
  delete t.drawn
  t.current = owed ? owed.to : (g.hand + 1) % 3
  if (!owed) return
  const from = t.seats[owed.from]!.hand
  const cards = [...from].sort((a, b) => a - b)
  shuffle(cards, `${t.seed}:${g.hand}:${g.swaps.length}`)
  t.drawn = cards[0]!
  from.splice(from.indexOf(t.drawn), 1)
  t.seats[owed.to]!.hand.push(t.drawn)
}

function teenOptions(t: Table): Play[] {
  const g = t.teen!
  if (handDone(t)) return [{ action: 'next', hand: g.hand + 1 }]
  if (g.trump === undefined) return suits.map((_, suit) => ({ action: 'trump', suit }))
  const { hand } = t.seats[t.current]!
  if (g.swaps.length) return hand.map(card => ({ action: 'give', card }))
  const led = trick(t)[0]
  const follow = hand.filter(c => led !== undefined && c % 4 === led % 4)
  return (follow.length ? follow : hand).map(c => ({ action: 'play', cards: [c] }))
}

/**
 * How good each play looks to the computer. It only uses what its own seat can see.
 * Shared games replay this on every device, so changing it would change games already being played.
 */
export function rateTeen(t: Table, plays: Play[], careless = false): number[] {
  const { hand } = t.seats[t.current]!
  const { trump, seen } = t.teen!
  const value = (c: number) => rank(c) - 4 + (c % 4 === trump ? 9 : 0)
  const table = trick(t)
  // Cards nobody has shown yet that would beat this one.
  const beaters = (c: number) => {
    let n = 0
    for (let x = rank(c) + 1; x <= 11; x++) if (![...hand, ...seen].includes(x * 4 + c % 4)) n++
    return n
  }
  return plays.map(p => {
    // Trumps: length first, then strength.
    if (p.action === 'trump') return hand.filter(c => c % 4 === p.suit).reduce((sum, c) => sum + 6 + rank(c) - 4, 0)
    // Give back something weak, from a short suit so it can be trumped later.
    if (p.action === 'give') return -value(p.card) * 3 - hand.filter(c => c % 4 === p.card % 4).length
    if (p.action !== 'play') return 0
    const c = p.cards[0]!
    const cost = value(c)
    if (!table.length) {
      // Lead what can't be beaten, and otherwise something small.
      const sure = careless ? rank(c) === 11 : !beaters(c)
      return sure ? 100 + (c % 4 === trump ? 5 : 0) - cost / 10 : -cost
    }
    if (trickWinner([...table, c], trump!) !== table.length) return -cost
    // Last to play: the cheapest card that wins. Second: only if it may hold.
    return table.length === 2 ? 100 - cost : beaters(c) < 2 || c % 4 === trump ? 50 - cost : -cost
  })
}

/** A play in Teen Do Paanch, then any computer turns that follow it. */
function runTeen(t: Table, p: Play) {
  const g = t.teen!
  for (;;) {
    playTeen(t, p)
    g.log.push(playText(p))
    if (t.winners.length || t.current < 3 - g.bots) return
    const plays = options(t)
    const scores = rateTeen(t, plays)
    p = plays[scores.indexOf(Math.max(...scores))]!
    t.by = t.current
  }
}

/** The table as it stood after this many plays, to show the computer's turns one at a time. */
export function teenAt(t: Table, plays: number): Table {
  const { log, bots } = t.teen!
  const past = deal('teen', 3, t.seed)
  for (const text of log.slice(0, plays)) applyPlay(past, text)
  past.teen!.bots = bots
  return past
}

function playTeen(t: Table, p: Play) {
  const g = t.teen!
  const { hand } = t.seats[t.current]!
  if (p.action === 'next') {
    // Whoever won too many is owed cards by whoever won too few.
    const over = g.tricks.map((n, i) => n - teenTarget(g.hand, i))
    g.swaps = []
    over.forEach((_, to) => over.forEach((_, from) => {
      while (over[to]! > 0 && over[from]! < 0) {
        g.swaps.push({ to, from })
        over[to]!--
        over[from]!++
      }
    }))
    g.hand++
    dealTeen(t)
  } else if (p.action === 'trump') {
    g.trump = p.suit
    for (const s of t.seats) s.hand.push(...t.stock.splice(0, 5))
    takeOwed(t)
  } else if (p.action === 'give') {
    const { from } = g.swaps.shift()!
    hand.splice(hand.indexOf(p.card), 1)
    t.seats[from]!.hand.push(p.card)
    g.given[from] = p.card
    t.last = 'Swapped a card'
    takeOwed(t)
  } else if (p.action === 'play') {
    const c = p.cards[0]!
    if (!trick(t).length) {
      t.pile = []
      t.leader = t.current
    }
    g.given = []
    hand.splice(hand.indexOf(c), 1)
    t.pile.push(c)
    g.seen.push(c)
    t.current = (t.current + 1) % 3
    if (t.pile.length < 3) return
    t.current = (t.leader + trickWinner(t.pile, g.trump!)) % 3
    g.tricks[t.current]!++
    if (!handDone(t)) return
    g.totals = g.totals.map((n, i) => n + g.tricks[i]!)
    t.current = (g.hand + 1) % 3 // the next dealer
    if (g.hand < 2) return
    t.out = [0, 1, 2].sort((a, b) => g.totals[b]! - g.totals[a]! || a - b)
    t.winners = t.out.filter(i => g.totals[i] === g.totals[t.out[0]!])
  }
}

// ------------------------------------------------------------------------ Ludo

/** What the current player rolls. Shown only once they tap the die. */
export const nextRoll = (t: Table) => rollOf(t.seed, t.ludo!.log.length)
export function ludoOptions(t: Table): Play[] {
  const die = nextRoll(t)
  const pieces = movable(t.ludo!, t.current, die)
  return pieces.length ? pieces.map(piece => ({ action: 'roll', die, piece })) : [{ action: 'roll', die }]
}
function playLudo(t: Table, p: Play) {
  if (p.action !== 'roll') return
  const l = t.ludo!
  const players = t.seats.length
  let { die, piece } = p
  for (;;) {
    const again = step(l, t.current, die, piece)
    if (l.pieces[t.current]!.every(at => at === HOME)) {
      const total = (i: number) => l.pieces[i]!.reduce((a, b) => a + b, 0)
      t.winners = [t.current]
      t.out = t.seats.map((_, i) => i).sort((a, b) =>
        homeCount(l.pieces[b]!) - homeCount(l.pieces[a]!) || total(b) - total(a) || a - b)
      return
    }
    if (!again) t.current = (t.current + 1) % players
    // The computer's turns follow at once, worked out the same way on every device.
    if (t.current < players - l.bots) return
    die = nextRoll(t)
    piece = choosePiece(l, t.current, die)
  }
}

// Generate every legal action. Replay uses exactly the same options as the UI.
export function options(t: Table): Play[] {
  if (t.winners.length) return []
  if (t.kind === 'rummy') return rummyOptions(t)
  if (t.kind === 'teen') return teenOptions(t)
  if (t.ludo) return ludoOptions(t)
  const seat = t.seats[t.current]!
  const cards = source(seat)
  if (cards === seat.down) return cards.map((_, slot) => ({ action: 'flip', slot }))
  const plays: Play[] = []
  const group: number[] = []
  for (const c of [...cards].sort((a, b) => a - b)) {
    if (!beatsPile(t, c)) continue
    if (t.kind === 'eights') {
      if (ranks[rank(c)] === '8') suits.forEach((_, suit) => plays.push({ action: 'play', cards: [c], suit }))
      else plays.push({ action: 'play', cards: [c] })
      continue
    }
    if (group.length && rank(group[0]!) !== rank(c)) group.length = 0
    // At most three earlier cards share this rank. Include all suit choices.
    for (let mask = 0; mask < 1 << group.length; mask++) {
      const set = [...group.filter((_, i) => mask & (1 << i)), c]
      if (!t.size || set.length === t.size) plays.push({ action: 'play', cards: set })
    }
    group.push(c)
  }
  if (t.kind === 'presidents' && t.pile.length) plays.push({ action: 'pass' })
  if (!plays.length) {
    if (t.kind === 'palace') plays.push({ action: 'take' })
    else plays.push({ action: t.stock.length || t.pile.length > 1 ? 'draw' : 'pass' })
  }
  return plays
}

function advance(t: Table) {
  do t.current = (t.current + 1) % t.seats.length
  while (t.out.includes(t.current) || t.passed.includes(t.current))
}

function resolveTrick(t: Table) {
  // A player who went out may still own the last set. In that case even
  // the sole remaining challenger must have a chance to beat it.
  const challenger = t.seats.some((_, i) => i !== t.leader && !t.out.includes(i) && !t.passed.includes(i))
  if (challenger) return advance(t)
  t.current = t.leader
  t.passed = []
  t.pile = []
  t.size = 0
  if (t.out.includes(t.current)) advance(t)
  t.last += ' · New lead'
}

export const burnOnPickup = (t: Table) => t.seats.length - t.out.length === 2 && t.pickups === 2

function pickup(t: Table, seat: Seat) {
  if (burnOnPickup(t)) {
    t.last = 'Third pickup · Pile burned'
    t.pickups = 0
  } else {
    if (t.seats.length - t.out.length === 2) t.pickups++
    seat.hand.push(...t.pile)
  }
  t.pile = []
  advance(t)
}

export function applyPlay(t: Table, text: string, legacyMoveId?: string): boolean {
  const p = options(t).find(o => playText(o) === text)
  if (!p) return false
  const seat = t.seats[t.current]!
  t.last = text.slice(3)
  t.by = t.current
  if (t.kind === 'rummy') {
    playRummy(t, p, legacyMoveId)
    return true
  }
  if (t.ludo) {
    playLudo(t, p)
    return true
  }
  if (t.kind === 'teen') {
    runTeen(t, p)
    return true
  }
  if (p.action === 'pass') {
    t.passed.push(t.current)
    if (t.kind === 'presidents') resolveTrick(t)
    else if (t.passed.length === t.seats.length) {
      const low = Math.min(...t.seats.map(count))
      t.winners = t.seats.flatMap((s, i) => count(s) === low ? [i] : [])
    } else advance(t)
    return true
  }
  if (t.kind === 'eights') t.passed = []
  if (p.action === 'draw') {
    if (!t.stock.length) {
      t.stock = t.pile.splice(0, t.pile.length - 1)
      shuffle(t.stock, legacyMoveId ?? (t.seed + ':' + ++t.shuffles))
    }
    seat.hand.push(t.stock.pop()!)
    advance(t)
    return true
  }
  if (p.action === 'take') {
    pickup(t, seat)
    return true
  }
  const zone = source(seat)
  if (p.action !== 'play' && p.action !== 'flip') return false
  const played = p.action === 'play' ? p.cards : [seat.down[p.slot]!]
  for (const c of played) zone.splice(zone.indexOf(c), 1)
  const c = played[0]!
  if (p.action === 'flip') {
    t.last = 'Flipped ' + face(c)
    if (!beatsPile(t, c)) {
      // Keep the failed card in hand even on a third pickup.
      seat.hand.push(c)
      t.last += ' · Took the pile'
      pickup(t, seat)
      return true
    }
  }
  t.pile.push(...played)
  if (t.kind === 'eights') t.suit = p.action === 'play' ? p.suit ?? c % 4 : c % 4
  if (t.kind === 'presidents') {
    t.size = played.length
    t.leader = t.current
  }
  let burn = false
  if (t.kind === 'palace') {
    while (seat.hand.length < 3 && t.stock.length) seat.hand.push(t.stock.pop()!)
    burn = ranks[rank(c)] === '10' || (t.pile.length >= 4 && t.pile.slice(-4).every(x => rank(x) === rank(c)))
    if (burn) {
      t.pile = []
      t.last += ' · Burned the pile'
    }
  }
  if (!count(seat)) {
    t.out.push(t.current)
    if (t.kind === 'eights' || t.out.length === t.seats.length - 1) {
      t.winners = [t.out[0]!]
      if (t.kind !== 'eights') t.out.push(t.seats.findIndex((_, i) => !t.out.includes(i)))
      return true
    }
  }
  if (t.kind === 'presidents') resolveTrick(t)
  else if (!burn || !count(seat)) advance(t)
  return true
}

// Record the exact signed join IDs seen by the dealer, plus the host's seed
// share. A late arrival may sort before the deal but must never change an
// existing player's hand.
const legacyDealText = (joins: string[]) =>
  '🎲 Dealt cards for ' + (joins.length + 1) + ' · Seats ' + joins.join(' ')
export const dealText = (joins: string[], share: string) => legacyDealText(joins) + ' · Seed ' + share

/** Ludo, and Teen Do Paanch for two, start with this instead, naming how many seats the computer takes. */
export const startText = (joins: string[], share: string, bots: number) =>
  `🎲 Started for ${joins.length + 1 + bots} · Seats ${joins.join(' ')} · Seed ${share} · Computers ${bots}`

/** Any player can end a game that is going nowhere, such as when someone has stopped playing. */
export const endText = '🎲 Ended the game'

export function displayMove(text: string) {
  if (/^🎲 (Dealt cards|Started) for /.test(text)) return text.split(' · Seats ')[0]!
  if (text.startsWith(joinPrefix)) return legacyJoin
  if (text.startsWith(givePrefix)) return '🎲 Gave back a card' // only those two know which
  return text
}

// Joins all reply to the invitation so simultaneous joiners can take seats.
// The host references the final join, then every play references the last turn.
export function replayCards(messages: Pick<MessageView, 'id' | 'from' | 'text' | 'replyTo'>[]) {
  const byMessage = new Map<string, CardRound>()
  const rounds = new Map<string, CardRound>()
  const joins = new Map<string, { round: CardRound; pub: string; share?: string }>()
  for (const m of messages) {
    if (!m.text.startsWith('🎲 ')) continue
    if (!m.replyTo) {
      const kind = m.text === '🎲 Shithead · Join the table' ? 'palace' :
        cardKinds.find(k => cardInvite(k) === m.text)
      if (!kind) continue
      const round = { id: m.id, kind, players: [m.from], moves: [] }
      rounds.set(m.id, round)
      byMessage.set(m.id, round)
      continue
    }
    const r = byMessage.get(m.replyTo.id) ?? joins.get(m.replyTo.id)?.round
    if (!r || r.ended) continue
    if (m.text === endText) {
      // Before the deal only the host can. After it, anyone playing.
      if (r.table ? r.table.winners.length || m.replyTo.id !== r.moves.at(-1) || !r.players.includes(m.from) : m.from !== r.players[0]) continue
      r.ended = m.from
      r.moves.push(m.id)
      byMessage.set(m.id, r)
      continue
    }
    // Old joins without a shuffle contribution never seat a player
    // in a new lobby. Only a complete old deal can activate those joins.
    if (!r.table && m.replyTo.id === r.id && m.text === legacyJoin) {
      r.needsRejoin = true
      joins.set(m.id, { round: r, pub: m.from })
      continue
    }
    if (!r.table && m.replyTo.id === r.id && m.text.startsWith(joinPrefix)) {
      const share = m.text.slice(joinPrefix.length)
      if (!validShare(m.from, r.id, share)) continue
      joins.set(m.id, { round: r, pub: m.from, share })
      if (r.players.includes(m.from) || r.players.length >= cardGames[r.kind].max) continue
      r.players.push(m.from)
    } else if (!r.table) {
      if (m.from !== r.players[0] || m.text.length > 400) continue
      const [, seats, seed, computers] = m.text.split(/ · (?:Seats|Seed|Computers) /)
      // Teen Do Paanch needs three, so two people can have the computer as the third.
      const seated = isLudo(r.kind) ? /^[0-2]$/ : r.kind === 'teen' ? /^1$/ : undefined
      const bots = seated?.test(computers ?? '') ? Number(computers) : 0
      const ids = seats?.split(' ')
      if (!ids || ids.length + (r.kind === 'teen' ? bots : 0) < cardGames[r.kind].min - 1 || ids.length + bots > cardGames[r.kind].max - 1 || m.replyTo.id !== ids.at(-1)) continue
      const legacy = seed === undefined && legacyDealText(ids) === m.text
      const shares: string[] = []
      if (!legacy) {
        if (!seed || (computers === undefined ? dealText(ids, seed) : seated?.test(computers) && startText(ids, seed, bots)) !== m.text || !validShare(m.from, r.id, seed)) continue
        shares.push(seed)
      }
      const roster = [m.from]
      for (const id of ids) {
        const join = joins.get(id)
        if (!join || join.round !== r || roster.includes(join.pub)) break
        if (legacy !== (join.share === undefined)) break
        roster.push(join.pub)
        if (join.share) shares.push(join.share)
      }
      if (roster.length !== ids.length + 1) continue
      delete r.needsRejoin
      r.players = [...roster, ...computerSeats.slice(0, bots)]
      r.moves = ids
      if (legacy) {
        r.legacyDeal = true
        for (const id of ids) byMessage.set(id, r)
      }
      r.table = deal(r.kind, r.players.length, legacy ? m.id : deckSeed(r.id, shares), bots)
    } else {
      if (m.replyTo.id !== r.moves.at(-1) || m.from !== r.players[r.table.current] || !applyPlay(r.table, m.text, r.legacyDeal ? m.id : undefined)) continue
    }
    r.moves.push(m.id)
    byMessage.set(m.id, r)
  }
  return { byMessage, rounds }
}
