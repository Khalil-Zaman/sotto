import { expect, it } from 'vitest'
import type { InnerEvent } from '../protocol/schema'
import { describe as says } from '../pwa/notice'
import { boardInvite, invitation, roomGames } from './games'
import { callsFor } from './calls'
import { cardInvite, dealText, joinText, options, playText, seedShare } from './cards'
import { generateIdentity } from '../crypto/identity'
import type { MessageView } from './view'

type Room = NonNullable<Parameters<typeof callsFor>[0]>
const say = (id: string, from: string, text: string, to?: string) =>
  ({ id, from, text, replyTo: to ? { id: to } : undefined, ts: 1 }) as unknown as MessageView
const room = (log: MessageView[], rest: object = {}): Room =>
  ({ ...roomGames(log), gameLog: new Map([[log[0]?.id ?? '', log.slice(1)]]), notes: new Map(), snaps: [], ...rest }) as Room
const told = (r: Room, id: string, people: string[]) => people.filter(p => callsFor(r, id, p))

it('tells the other player about a move, and nobody about one that did not count', () => {
  const log = [say('0', 'a', invitation('crosses')), say('1', 'a', '🎲 X at A1', '0'), say('2', 'b', '🎲 O at B2', '1'), say('3', 'c', '🎲 O at C3', '1')]
  expect(told(room(log), '2', ['a', 'b', 'c'])).toEqual(['a'])
  expect(told(room(log), '3', ['a', 'b', 'c'])).toEqual([])
  expect(told(room(log), '0', ['b', 'c'])).toEqual(['b', 'c'])
  expect(told(room(log), 'ordinary chat', ['c'])).toEqual(['c'])
})

it('tells anyone who could take the empty seat about an opening move', () => {
  expect(told(room([say('0', 'a', invitation('crosses')), say('1', 'a', '🎲 X at A1', '0')]), '1', ['a', 'b', 'c'])).toEqual(['b', 'c'])
  const chess = [say('0', 'a', boardInvite('chess')), say('1', 'a', '🎲 Chess e2–e4', '0')]
  expect(roomGames(chess).byMessage.has('1')).toBe(true)
  expect(told(room(chess), '1', ['a', 'b', 'c'])).toEqual(['b', 'c'])
})

it('tells everyone at the table about joins, the deal and finished turns', () => {
  const people = [generateIdentity(), generateIdentity(), generateIdentity(), generateIdentity()]
  const [a, b, c, watching] = people.map(p => p.publicKey) as [string, string, string, string]
  const all = [a, b, c, watching]
  const share = (i: number) => seedShare(people[i]!, 'g')
  const log = [say('g', a, cardInvite('rummy')), say('jb', b, joinText(share(1)), 'g'), say('jc', c, joinText(share(2)), 'g')]
  expect(told(room(log), 'jc', all)).toEqual([a, b])
  log.push(say('deal', a, dealText(['jb', 'jc'], share(0)), 'jc'))
  const r = roomGames(log).rounds.get('g')!
  if (!('table' in r) || !r.table) throw Error('not dealt')
  expect(told(room(log), 'deal', all).sort()).toEqual([b, c].concat(r.players[r.table.current] === a ? [a] : []).sort())

  // Drawing a card is only half a turn. The discard finishes it.
  const now = () => (roomGames(log).rounds.get('g') as typeof r)
  const mover = r.players[r.table.current]!
  log.push(say('draw', mover, playText(options(now().table!)[0]!), 'deal'))
  expect(now().moves).toContain('draw')
  expect(told(room(log), 'draw', all.filter(p => p !== mover))).toEqual([])
  const discard = options(now().table!).map(playText).find(t => roomGames([...log, say('x', mover, t, 'draw')]).byMessage.get('x') &&
    (() => { const g = roomGames([...log, say('x', mover, t, 'draw')]).rounds.get('g') as typeof r; return g.players[g.table!.current] !== mover })())!
  log.push(say('discard', mover, discard, 'draw'))
  expect(told(room(log), 'discard', all.filter(p => p !== mover))).toEqual([a, b, c].filter(p => p !== mover))
})

it('tells the other players about a message in the game chat', () => {
  const log = [say('0', 'a', invitation('crosses')), say('1', 'a', '🎲 X at A1', '0'), say('2', 'b', '🎲 O at B2', '1')]
  const r = room(log, { notes: new Map([['0', [{ id: 'n', from: 'a', text: 'Good luck' }]]]) })
  expect(told(r, 'n', ['a', 'b', 'c'])).toEqual(['b'])
})

it('tells the drawer about guesses, and everyone who guessed how it ended', () => {
  const snap = { id: 's', from: 'a', mode: 'draw', caption: 'old style' }
  const guess = { id: 'n1', from: 'b', text: 'Cat' }
  const other = { id: 'n2', from: 'c', text: 'Dog' }
  const open = room([], { snaps: [snap], notes: new Map([['s', [guess, other]]]) })
  expect(told(open, 'n1', ['a', 'c', 'd'])).toEqual(['a'])
  const won = room([], { snaps: [snap], notes: new Map([['s', [guess, other, { id: 'n3', from: 'a', text: 'Winner', award: 'n1' }]]]) })
  expect(told(won, 'n3', ['b', 'c', 'd'])).toEqual(['b', 'c'])
  expect(told(room([], { notes: new Map([['gone', [guess]]]) }), 'n1', ['a'])).toEqual([])
})

it('says what happened without giving cards away', () => {
  const text = (t: string, type = 'chat', more = {}) => says({ type, body: { text: t, ...more } } as unknown as InnerEvent)
  expect(text(cardInvite('rummy'))).toMatch(/ · Join the table$/)
  expect(text('🎲 Joined the table · abc')).toBe('Joined the game')
  expect(text('🎲 Dealt cards for 3 · Seats x y · Seed z')).toBe('Started the game')
  expect(text('🎲 Resigned')).toBe('Resigned')
  expect(text('🎲 X at A1')).toBe('Made a move')
  expect(text('Is it a cat?', 'thread', { root: 's' })).toBe('Is it a cat?')
  expect(text('Winner', 'thread', { root: 's', award: 'n' })).toBe('Picked a winner')
  expect(text('Dinner at 8?')).toBe('Dinner at 8?')
})
