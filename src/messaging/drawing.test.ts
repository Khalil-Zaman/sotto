import { expect, it } from 'vitest'
import { nearly, readDrawing, tidyGuess, wordClue, words } from './drawing'

const snap = (word: string) => ({ mode: 'draw' as const, from: 'drawer', caption: wordClue(word) })
const say = (id: string, from: string, text: string, award?: string) => ({ id, from, text, ...(award ? { award } : {}) })

it('offers unique words that fit the clue, without showing them', () => {
  expect(new Set(words).size).toBe(words.length)
  for (const w of words) {
    expect(w).toMatch(/^[a-z]+( [a-z]+)*$/)
    const s = snap(w)
    expect(s.caption).not.toContain(` ${w} `)
    expect(readDrawing(s, [])).toMatchObject({ word: w, over: false, letters: w.split(' ').map(x => x.length) })
  }
})

it('gives the win to the first right guess, however it is typed', () => {
  const s = snap('ice cream')
  for (const text of ['ice cream', 'Ice-Cream!', 'an icecream', ' THE  ice cream ']) {
    expect(readDrawing(s, [say('1', 'b', 'snow'), say('2', 'c', text), say('3', 'b', 'ice cream')]))
      .toMatchObject({ over: true, winner: 'c', guess: '2', word: 'ice cream' })
  }
  expect(readDrawing(s, [say('1', 'b', 'cream')])).toMatchObject({ over: false })
})

it('never lets the drawer win, but they can reveal the word or accept a near miss', () => {
  const s = snap('boat')
  const revealed = readDrawing(s, [say('1', 'drawer', 'boat'), say('2', 'b', 'boat')])!
  expect(revealed.over).toBe(true)
  expect(revealed.winner).toBeUndefined()
  expect(readDrawing(s, [say('1', 'b', 'ship'), say('2', 'drawer', 'Winner', '1')])).toMatchObject({ winner: 'b', guess: '1' })
  // Not by anyone else, and not for the drawer's own message.
  expect(readDrawing(s, [say('1', 'b', 'ship'), say('2', 'c', 'Winner', '1')])!.over).toBe(false)
  expect(readDrawing(s, [say('1', 'drawer', 'ship'), say('2', 'drawer', 'Winner', '1')])!.over).toBe(false)
})

it('leaves older drawings as they were', () => {
  expect(readDrawing({ mode: 'draw', from: 'a', caption: 'My cat' }, [])).toBeUndefined()
})

it('hints at a near miss, but not at a different word', () => {
  const near = (word: string, guess: string) => nearly(readDrawing(snap(word), [])!, guess)
  for (const [word, guess] of [['elephant', 'elefant'], ['carrot', 'carrots'], ['ice cream', 'cream'], ['fire engine', 'Fire']]) expect(near(word!, guess!)).toBe(true)
  for (const [word, guess] of [['cat', 'bat'], ['elephant', 'giraffe'], ['boat', 'ship'], ['cat', '!'], ['cat', 'the cat']]) expect(near(word!, guess!)).toBe(false)
})

it('accepts a right answer in a sentence, in the plural or by its other name', () => {
  const tidy = (word: string, guess: string) => tidyGuess(readDrawing(snap(word), [])!, guess)
  for (const [word, guess] of [['cat', "it's a cat"], ['cat', 'Is it a cat?'], ['cat', 'cats'], ['traffic light', 'I think it is a traffic light'],
    ['donut', 'doughnut'], ['rabbit', 'a bunny'], ['present', 'gifts'], ['bus', 'buses']]) expect(tidy(word!, guess!)).toBe(word)
  // Listing everything isn't a guess, and a wrong one is sent as typed.
  for (const guess of ['cat dog bird', "It's a dog", 'catch', 'not a cat']) expect(tidy('cat', guess)).toBe(guess)
  expect(tidyGuess(undefined, "it's a cat")).toBe("it's a cat")
})
