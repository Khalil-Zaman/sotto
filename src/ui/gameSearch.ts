import { challengeNames, type Challenge } from '../messaging/media'
import { soloName, type SoloGame } from '../messaging/solo'

export type AnyGame = SoloGame | Challenge

/** In the order they are offered. Classic Ludo is a choice inside Ludo. */
export const allGames: AnyGame[] = ['ludo', 'teen', 'draw', 'chess', 'rummy', 'four', 'crosses', 'checkers', 'caption', 'hunt', 'palace', 'presidents', 'eights']
export const isChallenge = (g: AnyGame): g is Challenge => Object.hasOwn(challengeNames, g)

/** Other names people know them by. */
const also: Partial<Record<AnyGame, string>> = {
  ludo: 'parchisi parcheesi ludo star king dice board quick classic',
  teen: '3 2 5 325 3-2-5 teen do panch paach paanch cards trumps',
  draw: 'pictionary drawing guess everyone',
  caption: 'meme photo funny everyone',
  hunt: 'scavenger photo everyone',
  chess: 'board shatranj',
  checkers: 'draughts board',
  four: 'connect 4 four in a row line board',
  crosses: 'tic tac toe x o xo board',
  rummy: 'cards remi gin',
  palace: 'cards shithead',
  presidents: 'cards president',
  eights: 'cards uno 8 8s crazy',
}
const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim()

export function findGames<T extends AnyGame>(list: T[], query: string): T[] {
  const words = plain(query).split(' ').filter(Boolean)
  return list.filter(g => {
    const text = plain((isChallenge(g) ? challengeNames[g] : soloName(g as SoloGame)) + ' ' + (also[g] ?? ''))
    return words.every(w => text.includes(w) || text.replaceAll(' ', '').includes(w))
  })
}
