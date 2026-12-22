import { canMove, canPlay, gameOver, isCardRound, myTurn, type RoomGame } from '../messaging/games'
import { snapOver } from '../messaging/drawing'
import { challenge } from '../messaging/media'
import type { RoomView } from '../messaging/view'
import { inline } from './components/SnapCard'

const KEY = 'sotto.seen-games'
const week = 7 * 86400_000
let seen: Set<string> | undefined
const seenGames = () => seen ??= new Set(JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[])

/** An empty seat in a game someone else started. */
const openSeat = (r: RoomGame, self: string) => !gameOver(r) && !isCardRound(r) && r.players.length === 1 &&
  r.players[0] !== self && ('position' in r ? canMove(r, self) : canPlay(r, self))
export const wantsYou = (r: RoomGame, self: string) => myTurn(r, self) || openSeat(r, self)

function invites(room: RoomView, self: string) {
  return [...[...room.rounds.values()].filter(r => openSeat(r, self)).map(r => r.id),
    ...room.snaps.filter(s => challenge(s.mode) && s.from !== self && !snapOver(s, room.notes.get(s.id)) &&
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
  const self = room.members.find(m => m.isSelf)!.pub
  // A game left alone for a week stops asking.
  const turns = [...room.rounds.values()].filter(r => myTurn(r, self) &&
    (room.gameLog.get(r.id)?.at(-1)?.ts ?? Date.now()) + week > Date.now()).length
  const games = turns + invites(room, self).filter(id => !seenGames().has(id)).length
  const snaps = room.snaps.filter(s => !challenge(s.mode) && !inline(s) && s.from !== self && !s.opened.includes(self) &&
    s.data.length === s.parts.length).length
  return { turns, games, snaps, all: Math.max(room.unread, games + snaps) }
}
