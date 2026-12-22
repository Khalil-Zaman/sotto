import { boardNames, ChessReplay, CheckersReplay, resignText, type BoardKind } from '../protocol/boards'
import { applyPlay, cardGames, deal, isLudo, type CardKind } from './cards'
import { games, invitation, replay, type Kind, type RoomGame } from './games'

/** Games against the computer. They stay on this device and never touch a room. */
export type SoloGame = Kind | BoardKind | CardKind
export const levels = ['Easy', 'Medium', 'Hard'] as const
export type Level = (typeof levels)[number]
export interface Solo {
  game: SoloGame
  level: Level
  /** Cards: decides the shuffle. */
  seed: string
  botStarts: boolean
  moves: string[]
}
export const you = 'you'

const isCards = (g: SoloGame): g is CardKind => Object.hasOwn(cardGames, g)
const isBoard = (g: SoloGame): g is BoardKind => Object.hasOwn(boardNames, g)
export const isSoloGame = (g: unknown): g is SoloGame => typeof g === 'string' &&
  [games, boardNames, cardGames].some(list => Object.hasOwn(list, g))
export const soloName = (g: SoloGame) => isCards(g) ? cardGames[g].name : isBoard(g) ? boardNames[g] : games[g].name

/** Rebuild the game from its moves. Undefined if any of them isn't legal. */
export function soloRound(s: Solo): RoomGame | undefined {
  const { game, moves } = s
  const ids = moves.map((_, i) => String(i + 1))
  const pair = s.botStarts ? ['bot1', you] : [you, 'bot1']
  if (isCards(game)) {
    const bots = isLudo(game) ? 3 : cardGames[game].min - 1
    const players = [you, ...Array.from({ length: bots }, (_, i) => 'bot' + (i + 1))]
    const table = deal(game, players.length, s.seed, isLudo(game) ? bots : 0)
    if (!moves.every(m => applyPlay(table, m))) return
    return { id: '0', kind: game, players, moves: ids, table }
  }
  if (isBoard(game)) {
    const rules = game === 'chess' ? new ChessReplay() : new CheckersReplay()
    for (const m of moves) {
      if (rules.result) return
      if (m === resignText) rules.result = { winner: pair.indexOf('bot1'), reason: 'Resignation' }
      else if (!rules.play(m)) return
    }
    return { id: '0', kind: game, players: pair, moves: ids, position: rules.position() }
  }
  const log = [invitation(game), ...moves].map((text, i) => ({
    id: String(i), from: pair[(i + 1) % 2]!, text, ...(i ? { replyTo: { id: String(i - 1) } } : {}),
  }))
  log[0]!.from = pair[0]!
  const round = replay(log).rounds.get('0')!
  return round.moves.length === moves.length ? { ...round, players: pair } : undefined
}

export function isSolo(x: unknown): x is Solo {
  const s = x as Solo | null
  return !!s && typeof s === 'object' && isSoloGame(s.game) && levels.includes(s.level) && typeof s.seed === 'string' &&
    typeof s.botStarts === 'boolean' && Array.isArray(s.moves) && s.moves.every(m => typeof m === 'string') && !!soloRound(s)
}
