import { sha256 } from '@noble/hashes/sha2.js'
import { sign, verify, type Identity } from '../crypto/identity'
import { utf8 } from '../crypto/encoding'
import type { MessageView } from './view'

export const cardGames = {
  rummy: {
    name: 'Rummy',
    min: 2,
    hint: 'Collect sets and runs, then go out',
    rules: 'Two players get 10 cards, three or four get 7, five get 6. On your turn, draw from the deck or take the top discard. Then, if you like, lay down sets (three or four of a rank) and runs (three or more in a row in one suit), or add cards to anything on the table. Discard to end your turn. An ace is low or high, but runs don’t wrap around. You can’t discard the card you just took from the discards, unless it’s your last. First to empty their hand wins. If the deck runs out a third time, the fewest points left wins: face cards 10, aces 1, the rest their number.',
  },
  palace: {
    name: 'Palace',
    min: 3,
    hint: 'Empty your hand, then your table',
    rules: 'Play one or more equal cards at least as high as the top card. A 2 resets the pile. A 10 or four equal ranks on top burn it and give you another turn. Draw back to three. Once your hand is empty, use your face-up cards, then flip blind. A failed flip or no legal play means taking the pile. With two players left, every third pickup burns the pile instead. Avoid finishing last.',
  },
  presidents: {
    name: 'Presidents',
    min: 3,
    hint: 'Beat the set or pass',
    rules: 'Lead with a single or a set of equal ranks. Beat it with exactly as many cards of a higher rank, from 3 low to 2 high. Passing sits you out until the pile clears. The last player to beat the pile leads again, or the next player if they went out. First out is President. Each deal stands alone.',
  },
  eights: {
    name: 'Crazy Eights',
    min: 3,
    hint: 'Match a suit or change it with an 8',
    rules: 'Match the top rank or the active suit. Play an 8 at any time to name a new suit. If stuck, draw one and end your turn. The pile recycles when needed. First out wins. If nobody can draw or play, the smallest hand wins. Ties share the win.',
  },
}
export type CardKind = keyof typeof cardGames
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
  seed: string
  shuffles: number
  /** Rummy: cards laid down, in order */
  melds?: number[][]
  /** Rummy: the card drawn this turn, undefined until then */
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

export function deal(kind: CardKind, players: number, seed: string): Table {
  if (!Number.isInteger(players) || players < cardGames[kind].min || players > 5) throw new Error('Unexpected number of players')
  const stock = Array.from({ length: 52 }, (_, i) => i)
  shuffle(stock, seed)
  const seats: Seat[] = Array.from({ length: players }, () => ({ hand: [], up: [], down: [] }))
  const t: Table = {
    kind, seats, stock, pile: [], current: 0, suit: 0, size: 0, leader: 0,
    passed: [], out: [], winners: [], pickups: 0, last: 'Cards dealt', seed, shuffles: 0,
  }
  if (kind === 'rummy') {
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
  | { action: 'take' } | { action: 'pass' } | { action: 'draw' }

export function playText(p: Play) {
  switch (p.action) {
    case 'take': return '🎲 Took the pile'
    case 'pickup': return '🎲 Took ' + face(p.card)
    case 'meld': return '🎲 Laid down ' + p.cards.map(face).join(' ')
    case 'add': return '🎲 Added ' + face(p.card) + ' to ' + p.to.map(face).join(' ')
    case 'discard': return '🎲 Discarded ' + face(p.card)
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

// Generate every legal action. Replay uses exactly the same options as the UI.
export function options(t: Table): Play[] {
  if (t.winners.length) return []
  if (t.kind === 'rummy') return rummyOptions(t)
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
  if (t.kind === 'rummy') {
    playRummy(t, p, legacyMoveId)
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

export function displayMove(text: string) {
  if (text.startsWith('🎲 Dealt cards for ')) return text.split(' · Seats ')[0]!
  if (text.startsWith(joinPrefix)) return legacyJoin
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
    if (!r) continue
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
      if (r.players.includes(m.from) || r.players.length >= 5) continue
      r.players.push(m.from)
    } else if (!r.table) {
      if (m.from !== r.players[0] || m.text.length > 400) continue
      const [, seats, seed] = m.text.split(/ · (?:Seats|Seed) /)
      const ids = seats?.split(' ')
      if (!ids || ids.length < cardGames[r.kind].min - 1 || ids.length > 4 || m.replyTo.id !== ids.at(-1)) continue
      const legacy = seed === undefined && legacyDealText(ids) === m.text
      const shares: string[] = []
      if (!legacy) {
        if (!seed || dealText(ids, seed) !== m.text || !validShare(m.from, r.id, seed)) continue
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
      r.players = roster
      r.moves = ids
      if (legacy) {
        r.legacyDeal = true
        for (const id of ids) byMessage.set(id, r)
      }
      r.table = deal(r.kind, roster.length, legacy ? m.id : deckSeed(r.id, shares))
    } else {
      if (m.replyTo.id !== r.moves.at(-1) || m.from !== r.players[r.table.current] || !applyPlay(r.table, m.text, r.legacyDeal ? m.id : undefined)) continue
    }
    r.moves.push(m.id)
    byMessage.set(m.id, r)
  }
  return { byMessage, rounds }
}
