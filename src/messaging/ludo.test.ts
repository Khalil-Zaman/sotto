import { describe, expect, it } from 'vitest'
import { generateIdentity } from '../crypto/identity'
import { applyPlay, cardInvite, dealText, displayMove, joinText, nextRoll, ludoOptions, options, playText, deal, replayCards, seedShare, startText } from './cards'
import { choosePiece, HOME, movable, rollOf, startLudo, step, type Ludo } from './ludo'

const at = (pieces: number[][], sixes = 0): Ludo => ({ ...startLudo(pieces.length, pieces[0]!.length, 0), pieces, sixes })

describe('Ludo', () => {
  it('rolls every number about equally, the same on every device', () => {
    const counts = [0, 0, 0, 0, 0, 0]
    for (let i = 0; i < 6000; i++) counts[rollOf('seed', i) - 1]!++
    for (const n of counts) expect(n).toBeGreaterThan(880)
    expect(Array.from({ length: 12 }, (_, i) => rollOf('fixed', i))).toMatchInlineSnapshot(`
      [
        3,
        1,
        6,
        6,
        5,
        3,
        4,
        6,
        1,
        3,
        4,
        3,
      ]
    `)
  })

  it('needs a six to leave the yard and the exact number to get home', () => {
    const l = at([[-1, 53], [-1, -1]])
    expect(movable(l, 0, 5)).toEqual([])
    expect(movable(l, 0, 3)).toEqual([1])
    expect(movable(l, 0, 6)).toEqual([0])
    expect(step(l, 0, 3, 1)).toBe(true) // getting home rolls again
    expect(l.pieces[0]).toEqual([-1, HOME])
  })

  it('captures on open squares but never on stars or start squares', () => {
    // Opposite players: seat 1 starts 26 squares on, so its 3 is seat 0's 29.
    const l = at([[27, -1], [3, -1]])
    expect(step(l, 0, 2, 0)).toBe(true)
    expect(l.pieces).toEqual([[29, -1], [-1, -1]])
    expect(l.log[0]!.sent).toEqual([[1, 0]])
    const safe = at([[32, -1], [8, -1]]) // seat 1 waits on a star
    expect(step(safe, 0, 2, 0)).toBe(false)
    expect(safe.pieces).toEqual([[34, -1], [8, -1]])
    const column = at([[50, -1], [25, -1]]) // the home column belongs to one player
    step(column, 0, 1, 0)
    expect(column.pieces[1]).toEqual([25, -1])
  })

  it('gives another roll for a six, but wastes the third in a row', () => {
    const l = at([[1, -1], [-1, -1]])
    expect(step(l, 0, 6, 0)).toBe(true)
    expect(step(l, 0, 6, 0)).toBe(true)
    expect(movable(l, 0, 6)).toEqual([])
    expect(step(l, 0, 6)).toBe(false)
    expect(l.pieces[0]).toEqual([13, -1])
    expect(l.sixes).toBe(0)
  })

  it('has the computer capture when it can', () => {
    expect(choosePiece(at([[27, 40], [3, -1]]), 0, 2)).toBe(0)
  })

  it('accepts only the real roll and a piece that can move', () => {
    const t = deal('ludo', 2, 'x')
    const die = nextRoll(t)
    expect(applyPlay(t, `🎲 Rolled ${die % 6 + 1} · piece 1`)).toBe(false)
    expect(applyPlay(t, `🎲 Rolled ${die} · piece 3`)).toBe(false)
    expect(applyPlay(t, `🎲 Rolled ${die} · no move`)).toBe(false)
    expect(applyPlay(t, playText(ludoOptions(t)[0]!))).toBe(true)
  })

  it('finishes with one winner at every table size, computers included', () => {
    const lengths: Record<string, number[]> = {}
    for (const kind of ['ludo', 'ludoClassic'] as const) for (const [players, bots] of [[2, 0], [3, 0], [4, 0], [3, 1], [4, 2], [4, 3]] as const) {
      for (let i = 0; i < 25; i++) {
        const t = deal(kind, players, `${players}-${i}`, bots)
        const texts: string[] = []
        while (!t.winners.length) {
          expect(t.current).toBeLessThan(players - bots) // never left waiting for a computer
          const plays = options(t)
          texts.push(playText(plays[(i + texts.length) % plays.length]!))
          expect(applyPlay(t, texts.at(-1)!)).toBe(true)
          expect(texts.length).toBeLessThan(2000)
        }
        expect(t.ludo!.pieces[t.winners[0]!]!.every(p => p === HOME)).toBe(true)
        expect([...t.out].sort()).toEqual(Array.from({ length: players }, (_, n) => n))
        expect(t.out[0]).toBe(t.winners[0])
        const again = deal(kind, players, `${players}-${i}`, bots)
        for (const text of texts) applyPlay(again, text)
        expect(again).toEqual(t)
        ;(lengths[`${kind} ${players} seats ${bots} bots`] ??= []).push(texts.length)
      }
    }
    if (process.env.LENGTHS) console.log(Object.entries(lengths).map(([k, v]) => `${k}: ${Math.round(v.reduce((a, b) => a + b) / v.length)} taps`).join('\n'))
  }, 60_000)

  it('seats the computer only where the host asked, and works out its turns on every device', () => {
    const [a, b, c] = [generateIdentity(), generateIdentity(), generateIdentity()]
    const log: { id: string; from: string; text: string; replyTo?: { id: string } }[] = [{ id: '0', from: a!.publicKey, text: cardInvite('ludo') }]
    const add = (from: typeof a, text: string, parent: string) => { log.push({ id: String(log.length), from: from!.publicKey, text, replyTo: { id: parent } }); return String(log.length - 1) }
    const round = () => replayCards(log).rounds.get('0')!
    add(b, joinText(seedShare(b!, '0')), '0')
    const mine = seedShare(a!, '0')
    add(b, startText(['1'], seedShare(b!, '0'), 1), '1') // not the host
    add(a, startText(['1'], mine, 3), '1') // five seats
    add(a, startText(['1'], mine, 1).replace('for 3', 'for 4'), '1')
    expect(round().table).toBeUndefined()
    let tip = add(a, startText(['1'], mine, 1), '1')
    expect(displayMove(log.at(-1)!.text)).toBe('🎲 Started for 3')
    expect(round().players).toEqual([a!.publicKey, b!.publicKey, 'bot1'])
    add(c, joinText(seedShare(c!, '0')), '0') // too late
    for (let i = 0; !round().table!.winners.length; i++) {
      const r = round()
      const mover = r.players[r.table!.current] === a!.publicKey ? a : b
      const text = playText(options(r.table!)[i % options(r.table!).length]!)
      add(mover === a ? b : a, text, tip) // out of turn
      expect(round().moves).toHaveLength(r.moves.length)
      tip = add(mover, text, tip)
      expect(round().moves).toHaveLength(r.moves.length + 1)
    }
    expect(round().players).toHaveLength(3)
  }, 30_000)

  it('also starts without computers', () => {
    const [a, b] = [generateIdentity(), generateIdentity()]
    const log = [{ id: '0', from: a.publicKey, text: cardInvite('ludo'), replyTo: undefined as { id: string } | undefined },
      { id: '1', from: b.publicKey, text: joinText(seedShare(b, '0')), replyTo: { id: '0' } }]
    for (const text of [startText(['1'], seedShare(a, '0'), 0), dealText(['1'], seedShare(a, '0'))])
      expect(replayCards([...log, { id: '2', from: a.publicKey, text, replyTo: { id: '1' } }]).rounds.get('0')!.players).toHaveLength(2)
  })
})
