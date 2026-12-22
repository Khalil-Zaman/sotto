import { expect, it } from 'vitest'
import { allGames, findGames } from './gameSearch'

it('finds games by any name people use', () => {
  expect(findGames(allGames, '  ')).toEqual(allGames)
  for (const [query, game] of [['LUDO', 'ludo'], ['parchisi', 'ludo'], ['3,2,5', 'teen'], ['3 2 5', 'teen'], ['325', 'teen'], ['teen do paach', 'teen'], ['pictionary', 'draw'], ['uno', 'eights'], ['tic-tac', 'crosses'], ['connect 4', 'four'], ['photo hunt', 'hunt'], ['tictactoe', 'crosses'], ['xo', 'crosses'], ['noughts & crosses', 'crosses'], ['connect4', 'four'], ['crazy 8s', 'eights'], ['ludo!', 'ludo'], ['draw and guess', 'draw']] as const)
    expect(findGames(allGames, query), query).toContain(game)
  expect(findGames(allGames, 'zzz')).toEqual([])
})
