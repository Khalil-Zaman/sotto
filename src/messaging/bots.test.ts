import { describe, expect, it } from 'vitest'
import { boardBot, botMove, cardBot, chessBot } from './bots'
import { cardKinds, deal } from './cards'
import { gameOver, isCardRound, replay, invitation, type Round } from './games'
import { isSolo, soloRound, you, type Level, type Solo, type SoloGame } from './solo'

/** Same numbers every run. */
function seeded(n: number) {
  return () => {
    n = (n + 0x6d2b79f5) | 0
    let x = Math.imul(n ^ (n >>> 15), n | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}
const start = (game: SoloGame, level: Level, seed = 'a', botStarts = false): Solo => ({ game, level, seed, botStarts, moves: [] })
/** Let the bot play your seat too, by pretending the seats are swapped. */
function finish(s: Solo, your: Level, random: () => number, limit = 1500) {
  for (let i = 0; i < limit; i++) {
    const r = soloRound(s)!
    if (gameOver(r)) return { s, r }
    let move = botMove(s, random)
    if (!move) {
      if (isCardRound(r)) move = cardBot(r.table!, your, random)
      else move = botMove({ ...s, level: your, botStarts: !s.botStarts }, random)
    }
    s = { ...s, moves: [...s.moves, move!] }
    expect(soloRound(s), s.game + ' ' + move).toBeDefined()
  }
  throw Error(s.game + ' never ended')
}
const winner = (r: ReturnType<typeof finish>['r']) => 'position' in r ? r.players[r.position.result!.winner ?? 9] :
  isCardRound(r) ? r.players[r.table!.winners[0]!] : r.winning.length ? r.players[1 - r.moves.length % 2] : undefined

describe('computer players', () => {
  it.each([...cardKinds, 'checkers', 'four', 'crosses'] as SoloGame[])('%s always ends with only legal moves', (game) => {
    for (const level of ['Easy', 'Medium'] as const)
      for (let i = 0; i < 6; i++) finish(start(game, level, 's' + i, i % 2 === 1), level, seeded(i))
  }, 60_000)

  it('hard never loses at Noughts and Crosses', () => {
    for (let i = 0; i < 20; i++) expect(winner(finish(start('crosses', 'Hard', 'a', i % 2 === 1), 'Easy', seeded(i)).r)).not.toBe(you)
  }, 30_000)

  it('blocks and takes wins in Four in a Row', () => {
    const round = (columns: number[]) => {
      const texts = [invitation('four'), ...columns.map((c, i) => `🎲 ${i % 2 ? 'O' : 'X'} in column ${c}`)]
      return replay(texts.map((text, i) => ({ id: String(i), from: i ? 'ab'[(i - 1) % 2]! : 'a', text, ...(i ? { replyTo: { id: String(i - 1) } } : {}) })))
        .rounds.get('0') as Round
    }
    expect(boardBot(round([1, 7, 1, 7, 1]), 'Hard')).toBe('🎲 O in column 1')
    expect(boardBot(round([1, 7, 1, 7, 2, 7, 2]), 'Hard')).toBe('🎲 O in column 7')
  })

  it('hard beats easy more often than not', () => {
    for (const game of ['four', 'checkers'] as const) {
      let lost = 0
      for (let i = 0; i < 8; i++) if (winner(finish(start(game, 'Hard', 'a', i % 2 === 1), 'Easy', seeded(i)).r) === you) lost++
      expect(lost, game).toBeLessThan(3)
    }
  }, 60_000)

  it('hard takes more tricks than easy at Teen Do Paanch', () => {
    let easy = 0
    for (let i = 0; i < 20; i++) {
      const { r } = finish(start('teen', 'Hard', 's' + i), 'Easy', seeded(i))
      if (isCardRound(r)) easy += r.table!.teen!.totals[0]!
    }
    expect(easy / 20).toBeLessThan(9) // a fair share is 10
  }, 30_000)

  it('chess takes a mate in one and saves its queen', () => {
    const mate = start('chess', 'Hard', 'a', false)
    mate.moves = ['🎲 Chess f2–f3', '🎲 Chess e7–e5', '🎲 Chess g2–g4']
    expect(botMove(mate, seeded(1))).toBe('🎲 Chess d8–h4')
    expect(chessBot(mate.moves, 'Hard', seeded(1), -1)).toBe('🎲 Chess d8–h4') // no time left at all
    const s = { ...mate, moves: ['🎲 Chess e2–e4', '🎲 Chess d7–d5', '🎲 Chess e4–d5', '🎲 Chess d8–d5', '🎲 Chess b1–c3'] }
    expect(botMove(s, seeded(1))).toMatch(/Chess d5–/)
  }, 30_000)

  it('plays a whole chess game legally', () => {
    let s = start('chess', 'Medium')
    const random = seeded(3)
    for (let i = 0; i < 40 && !gameOver(soloRound(s)!); i++) {
      s = { ...s, moves: [...s.moves, (botMove(s, random) ?? botMove({ ...s, botStarts: true }, random))!] }
      expect(soloRound(s)).toBeDefined()
    }
  }, 60_000)

  it('cards: other hands do not change what it plays', () => {
    for (const kind of cardKinds) {
      const t = deal(kind, 3, 'x')
      const other = structuredClone(t)
      const [a, b] = [0, 1, 2].filter(i => i !== t.current)
      ;[other.seats[a!], other.seats[b!]] = [other.seats[b!]!, other.seats[a!]!]
      expect(cardBot(other, 'Hard', seeded(1))).toBe(cardBot(t, 'Hard', seeded(1)))
    }
  })

  it('refuses a damaged saved game', () => {
    expect(isSolo({ ...start('chess', 'Easy'), moves: ['🎲 Chess e2–e4'] })).toBe(true)
    expect(isSolo({ ...start('chess', 'Easy'), moves: ['🎲 Chess e2–e5'] })).toBe(false)
    expect(isSolo({ ...start('chess', 'Easy'), game: 'toString' })).toBe(false)
    expect(isSolo(null)).toBe(false)
  })
})
