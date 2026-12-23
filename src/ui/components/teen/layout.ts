// Where every card is, worked out from the game. The stage moves them there.
// Cards are rank * 4 + suit: ranks 7 to ace, suits ♣ ♦ ♥ ♠.

export interface View {
  /** Changes with each new hand, which gathers and deals the cards again. */
  deal: string
  hands: number[][]
  /** Not dealt yet. */
  stock: number[]
  /** This hand's cards in the order played, including any on the table. */
  played: number[]
  /** Cards on the table: up to three. A full trick stays until the next lead. */
  trick: number[]
  /** Who led the first trick of the hand. */
  opener: number
  trump?: number
  /** Your seat, or undefined when watching. */
  seat?: number
  /** Whose cards are at the bottom of the screen. */
  at: number
  /** Your cards that can be played now, and what to call when one is. */
  can: Map<number, () => void>
  /** It's your turn, so cards that can't be played are dimmed. */
  choosing: boolean
  fresh: (card: number) => boolean
}
export interface Point { x: number; y: number }
/** `floor` is where the bottom of your cards rests. */
export interface Frame { w: number; h: number; floor: number; arena: { x: number; y: number; w: number; h: number }; faces: Point[] }
export type Zone = 'deck' | 'hand' | 'rival' | 'trick' | 'pile'
export interface Pose { card: number; zone: Zone; x: number; y: number; turn: number; scale: number; z: number; up: boolean; order: number; seat: number; best: boolean }

export const suitOf = (c: number) => c % 4
export const rankOf = (c: number) => Math.floor(c / 4)
export function winnerOf(cards: number[], trump: number) {
  const power = (c: number) => rankOf(c) + (suitOf(c) === trump ? 100 : suitOf(c) === suitOf(cards[0]!) ? 0 : -100)
  return cards.reduce((top, c, i) => (power(c) > power(cards[top]!) ? i : top), 0)
}

/** Who led and who won each trick of the hand so far. */
export function tricksOf(v: Pick<View, 'played' | 'opener' | 'trump'>) {
  const list: { cards: number[]; leader: number; winner?: number }[] = []
  let leader = v.opener
  for (let i = 0; i < v.played.length; i += 3) {
    const cards = v.played.slice(i, i + 3)
    const winner = cards.length === 3 ? (leader + winnerOf(cards, v.trump!)) % 3 : undefined
    list.push({ cards, leader, winner })
    leader = winner ?? leader
  }
  return list
}

/** Trumps first, then suits in alternating colours, high to low. */
export function sorted(hand: number[], trump?: number) {
  const order = [3, 2, 0, 1].sort((a, b) => Number(b === trump) - Number(a === trump))
  return [...hand].sort((a, b) => order.indexOf(suitOf(a)) - order.indexOf(suitOf(b)) || rankOf(b) - rankOf(a))
}

export const RATIO = 1.4
/** Card width and hand height for a screen: two rows on a phone held upright, otherwise one. */
export function sizes(w: number, h: number) {
  const rows = w < 760 && h > w * 0.95 ? 2 : 1
  const card = rows === 2 ? Math.min((w - 62) / 5, h * 0.092, 92) : Math.min((w - 90) / 10.6, h * (h < 520 ? 0.2 : 0.155), 112)
  return { rows, card, hand: rows * card * RATIO + (rows - 1) * 7 }
}

/** A small tilt that is always the same for a card, so nothing twitches. */
const tilt = (c: number) => (((c * 37) % 11) - 5) * 0.9

/** `mix` gives each card a place in the pack that says nothing about which card it is. */
export function poses(v: View, f: Frame, dealt: boolean, swept: boolean, mix: number[]): Pose[] {
  const { rows, card, hand: handHeight } = sizes(f.w, f.h)
  const tall = card * RATIO
  const cx = f.arena.x + f.arena.w / 2, cy = f.arena.y + f.arena.h / 2
  const place = (seat: number) => (['bottom', 'right', 'left'] as const)[(seat - v.at + 3) % 3]!
  const out: Pose[] = []
  const add = (p: Omit<Pose, 'best'> & { best?: boolean }) => out.push({ best: false, ...p })
  const everything = [...v.stock, ...v.hands.flat(), ...v.played]
  if (!dealt) {
    everything.sort((a, b) => mix[a]! - mix[b]!)
    everything.forEach((c, i) => add({ card: c, zone: 'deck', x: cx - i * 0.25, y: cy - i * 0.45, turn: 0, scale: 0.86, z: i, up: false, order: i, seat: -1 }))
    return out
  }
  v.stock.forEach((c, i) => add({ card: c, zone: 'deck', x: cx - i * 0.25, y: f.arena.y + f.arena.h * 0.3 - i * 0.45, turn: 0, scale: 0.62, z: i, up: false, order: i, seat: -1 }))

  v.hands.forEach((hand, seat) => {
    const where = place(seat)
    if (seat === v.seat) {
      const cards = sorted(hand, v.trump)
      const first = rows === 1 || cards.length <= 5 ? cards.length : Math.ceil(cards.length / 2)
      const lines = rows === 1 ? [cards] : [cards.slice(0, first), cards.slice(first)].filter(l => l.length)
      const widest = Math.max(...lines.map(l => l.length), 1)
      const gap = Math.min(card + 5, (f.w - 40 - card) / Math.max(1, widest - 1))
      const scale = Math.min(1, (gap - 3) / card)
      lines.forEach((line, row) => line.forEach((c, i) => {
        const bottom = f.floor - (lines.length - 1 - row) * (tall + 7) - tall / 2
        add({
          card: c, zone: 'hand', x: f.w / 2 + (i - (line.length - 1) / 2) * gap, y: bottom - (v.choosing && v.can.has(c) ? 7 : 0),
          turn: 0, scale, z: 60 + row * 12 + i, up: true, order: hand.indexOf(c) * 3 + ((seat - v.opener + 3) % 3), seat,
        })
      }))
      return
    }
    // Rivals hold a little fan of backs just inside their name.
    const n = hand.length, small = rows === 1 && f.h > 520 ? 0.5 : 0.42
    const step = Math.min(8.5, card * 0.14), wide = (n - 1) * step
    const face = f.faces[seat]!
    hand.forEach((c, i) => {
      const k = i - (n - 1) / 2
      const mid = where === 'left' ? face.x - 8 + wide / 2 : where === 'right' ? face.x + 8 - wide / 2 : f.w / 2
      const y = where === 'bottom' ? f.floor - handHeight / 2 : face.y + 33 + tall * small * 0.5
      add({ card: c, zone: 'rival', x: mid + k * step, y: y + k * k * 0.35, turn: k * 3.2, scale: small, z: 20 + i, up: false, order: i * 3 + ((seat - v.opener + 3) % 3), seat })
    })
  })

  // Room for the two rows a trick makes, below the rivals' fans.
  const size = Math.min(f.w < 500 ? 1.16 : Math.min(1.6, Math.max(1.16, 104 / card)), (f.arena.h * 0.92) / (tall * 1.62))
  const list = tricksOf(v)
  list.forEach((t, n) => {
    const live = n === list.length - 1 && v.trick.length > 0 && !(swept && t.winner !== undefined)
    t.cards.forEach((c, i) => {
      const seat = (t.leader + i) % 3, where = place(seat)
      if (live) {
        const x = where === 'left' ? -card * size * 0.8 : where === 'right' ? card * size * 0.8 : 0
        const y = where === 'bottom' ? tall * size * 0.3 : -tall * size * 0.22
        const best = t.winner === seat
        add({ card: c, zone: 'trick', x: cx + x, y: cy + y + f.arena.h * 0.05, turn: tilt(c) + (where === 'left' ? -4 : where === 'right' ? 4 : 0), scale: size * (best ? 1.06 : 1), z: 100 + i + (best ? 5 : 0), up: true, order: 0, seat, best })
      } else {
        const to = f.faces[t.winner!] ?? { x: cx, y: cy }
        add({ card: c, zone: 'pile', x: to.x, y: to.y, turn: tilt(c) * 5, scale: 0.16, z: 10, up: true, order: i, seat: t.winner! })
      }
    })
  })
  return out
}
