import { canMove, canPlay, gameOver, isCardRound, myTurn, type RoomGame } from '../messaging/games'
import { cardGames } from '../messaging/cards'
import { snapOver } from '../messaging/drawing'
import { challenge } from '../messaging/media'
import type { RoomView } from '../messaging/view'
import { inline } from './components/SnapCard'

const KEY = 'sotto.seen-games'
const week = 7 * 86400_000
let seen: Set<string> | undefined
const seenGames = () => seen ??= new Set(JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[])

/** An empty seat in a game someone else started. */
const openSeat = (r: RoomGame, self: string) => !r.players.includes(self) && !gameOver(r) &&
  (isCardRound(r) ? !r.table && r.players.length < cardGames[r.kind].max :
    r.players.length === 1 && ('position' in r ? canMove(r, self) : canPlay(r, self)))
/** Invitations nobody took up for a week stop asking. */
const recent = (room: RoomView, r: RoomGame) => (room.messages.find(m => m.id === r.id)?.ts ?? 0) + week > Date.now()
export const wantsYou = (room: RoomView, r: RoomGame, self: string) => myTurn(r, self) || (openSeat(r, self) && recent(room, r))

/**
 * A game of the same kind to join instead of starting another: one opened since
 * this one ended, or one that was already waiting when this one was opened.
 */
export function otherGame(room: RoomView, r: RoomGame, self: string) {
  const same = [...room.rounds.values()].filter(x => x.kind === r.kind && !gameOver(x) && recent(room, x))
  const at = (x: RoomGame) => room.messages.findIndex(m => m.id === x.id)
  const free = (x: RoomGame) => !x.players.includes(self) &&
    (isCardRound(x) ? !x.table && x.players.length < cardGames[x.kind].max : x.players.length === 1)
  if (gameOver(r)) return same.find(x => at(x) > at(r) && (x.players.includes(self) || free(x)))
  if (r.players.length === 1 && r.players[0] === self) return same.find(x => at(x) < at(r) && free(x))
}

/** Nobody has touched it for a week. */
export const stale = (room: RoomView, r: RoomGame) => !gameOver(r) && Math.max(room.messages.find(m => m.id === r.id)?.ts ?? 0,
  room.gameLog.get(r.id)?.at(-1)?.ts ?? 0) + week < Date.now()

function invites(room: RoomView, self: string) {
  return [...[...room.rounds.values()].filter(r => openSeat(r, self) && recent(room, r)).map(r => r.id),
    ...room.snaps.filter(s => challenge(s.mode) && s.from !== self && s.ts + week > Date.now() && !snapOver(s, room.notes.get(s.id)) &&
      !room.notes.get(s.id)?.some(n => n.from === self) && !room.snaps.some(x => x.replyTo === s.id && x.from === self)).map(s => s.id)]
}

/** Nobody has to join in: seeing an open game once is enough to clear its dot. */
export function seeGames(room: RoomView) {
  const all = seenGames()
  const fresh = invites(room, room.members.find(m => m.isSelf)!.pub).filter(id => !all.has(id))
  if (!fresh.length) return
  seen = new Set([...all, ...fresh].slice(-300))
  localStorage.setItem(KEY, JSON.stringify([...seen]))
  window.dispatchEvent(new Event('sotto-seen'))
}

/** What is waiting for this person in a chat, for the red dots. */
export function alerts(room: RoomView) {
  if (room.out) return { turns: 0, games: 0, snaps: 0, all: room.unread }
  const self = room.members.find(m => m.isSelf)!.pub
  // A game left alone for a week stops asking.
  const turns = [...room.rounds.values()].filter(r => myTurn(r, self) &&
    (room.gameLog.get(r.id)?.at(-1)?.ts ?? Date.now()) + week > Date.now()).length
  const games = turns + invites(room, self).filter(id => !seenGames().has(id)).length
  const snaps = room.snaps.filter(s => !challenge(s.mode) && !inline(s) && s.from !== self && !s.opened.includes(self) &&
    s.data.length === s.parts.length).length
  return { turns, games, snaps, all: Math.max(room.unread, games + snaps) }
}
