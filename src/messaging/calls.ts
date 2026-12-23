import { snapOver } from './drawing'
import { canMove, canPlay, gameOver, isCardRound, myTurn, type RoomGame } from './games'
import type { RoomView } from './view'

/** A two-player game still waiting for someone, who this person could be. */
const couldJoin = (r: RoomGame, pub: string) => r.players.length < 2 && !isCardRound(r) &&
  ('position' in r ? canMove(r, pub) : canPlay(r, pub))

/** Whether a message, game move or guess is worth notifying this person about. */
export function callsFor(room: Pick<RoomView, 'byMessage' | 'gameLog' | 'notes' | 'snaps'> | undefined, id: string, pub: string) {
  if (!room) return true
  const r = room.byMessage.get(id)
  if (r) {
    if (r.id === id || gameOver(r) || myTurn(r, pub)) return true
    const move = room.gameLog.get(r.id)?.find(m => m.id === id)
    if (!move || move.from === pub || !(r.players.includes(pub) || couldJoin(r, pub))) return false
    // Someone still playing, such as drawing a card before discarding, has more to come.
    return !myTurn(r, move.from) || /^🎲 (Dealt cards|Started) for /.test(move.text)
  }
  // A move or join that didn't count changes nothing for anyone.
  if ([...room.gameLog.values()].some(log => log.some(m => m.id === id))) return false
  for (const [root, notes] of room.notes) {
    const note = notes.find(n => n.id === id)
    if (!note) continue
    const game = room.byMessage.get(root)
    if (game) return note.from !== pub && game.players.includes(pub)
    // A guess or comment is for whoever posted it. Their answer, or the end of the game, is for everyone who took part.
    const snap = room.snaps.find(x => x.id === root)
    return !!snap && (snap.from === pub ||
      ((note.from === snap.from || snapOver(snap, notes)) && notes.some(n => n.from === pub)))
  }
  return true
}
