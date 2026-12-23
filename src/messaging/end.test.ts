import { expect, it } from 'vitest'
import { generateIdentity } from '../crypto/identity'
import { boardInvite, canEnd, gameOver, gameStatus, invitation, myTurn, roomGames } from './games'
import { cardInvite, dealText, endText, joinText, options, playText, seedShare, type CardRound } from './cards'
import type { MessageView } from './view'

const say = (id: string, from: string, text: string, to?: string) =>
  ({ id, from, text, replyTo: to ? { id: to } : undefined, ts: 1 }) as unknown as MessageView
const game = (log: MessageView[]) => roomGames(log).rounds.get(log[0]!.id)!

it('lets anyone playing end a card game, and nothing counts after that', () => {
  const [a, b, c] = [generateIdentity(), generateIdentity(), generateIdentity()]
  const share = (p: typeof a) => seedShare(p, 'g')
  const log = [say('g', a.publicKey, cardInvite('rummy')), say('j', b.publicKey, joinText(share(b)), 'g')]
  // Only the host can call it off before the deal.
  expect(gameOver(game([...log, say('e', b.publicKey, endText, 'g')]))).toBe(false)
  expect(gameOver(game([...log, say('e', a.publicKey, endText, 'j')]))).toBe(true)
  log.push(say('d', a.publicKey, dealText(['j'], share(a)), 'j'))
  const dealt = game(log) as CardRound
  expect(gameOver(game([...log, say('e', c.publicKey, endText, 'd')]))).toBe(false) // watching
  expect(gameOver(game([...log, say('e', b.publicKey, endText, 'j')]))).toBe(false) // someone moved first
  const waiting = dealt.players.find((_, i) => i !== dealt.table!.current)!
  log.push(say('e', waiting, endText, 'd'))
  expect(gameStatus(game(log), a.publicKey, p => p === waiting ? 'Bob' : 'Alice')).toBe('Bob ended the game')
  log.push(say('late', dealt.players[dealt.table!.current]!, playText(options(dealt.table!)[0]!), 'e'))
  expect(game(log).moves.at(-1)).toBe('e')
  expect(dealt.players.some(p => myTurn(game(log), p) || canEnd(game(log), p))).toBe(false)
})

it('ends the two-player games without upsetting whose turn it was', () => {
  const log = [say('0', 'a', invitation('crosses')), say('1', 'a', '🎲 X at A1', '0'), say('2', 'b', '🎲 O at B2', '1')]
  expect(gameOver(game([...log, say('3', 'c', endText, '2')]))).toBe(false)
  const ended = game([...log, say('3', 'b', endText, '2'), say('4', 'a', '🎲 X at A2', '2')])
  expect(ended).toMatchObject({ ended: 'b', moves: ['1', '2'] })
})

it('takes back a chess invitation, but only until someone joins', () => {
  const log = [say('0', 'a', boardInvite('chess'))]
  expect(canEnd(game(log), 'a')).toBe(true)
  expect(gameOver(game([...log, say('1', 'b', endText, '0')]))).toBe(false)
  expect(game([...log, say('1', 'a', endText, '0'), say('2', 'a', '🎲 Chess e2–e4', '1')])).toMatchObject({ ended: 'a', moves: ['1'] })
  log.push(say('1', 'a', '🎲 Chess e2–e4', '0'), say('2', 'b', '🎲 Chess e7–e5', '1'))
  expect(canEnd(game(log), 'a')).toBe(false)
  expect(gameOver(game([...log, say('3', 'a', endText, '2')]))).toBe(false)
})
