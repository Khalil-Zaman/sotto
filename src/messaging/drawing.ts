import { sha256 } from '@noble/hashes/sha2.js'
import { randomBytes, toB64u, utf8 } from '../crypto/encoding'
import type { Note, Snap } from './media'

export const words = `aeroplane|alarm clock|anchor|ant|apple|arm|astronaut|baby|backpack|balloon|banana|banana peel|baseball|basket|bat|bath|beach|bear|bed|bee|bell|bicycle|bird|birthday cake|boat|bone|book|boot|bottle|bowl|bridge|broom|bucket|burger|bus|butterfly|cactus|camel|camera|campfire|candle|car|carrot|castle|cat|caterpillar|chair|cheese|cherry|chicken|chimney|church|cloud|clown|compass|cow|crab|crocodile|crown|cup|dinosaur|dog|dolphin|donut|door|dragon|drum|duck|ear|egg|elephant|envelope|eye|feather|fire engine|fish|flag|flower|football|fork|fox|frog|ghost|giraffe|glasses|grapes|guitar|hammer|hat|headphones|heart|hedgehog|helicopter|horse|hot dog|house|ice cream|igloo|jellyfish|kangaroo|key|king|kite|ladder|lamp|leaf|lemon|lighthouse|lightning|lion|lollipop|mermaid|monkey|moon|mountain|mouse|mushroom|nose|octopus|onion|owl|palm tree|panda|parrot|pear|pencil|penguin|piano|pig|pineapple|pirate|pizza|popcorn|present|pumpkin|rabbit|rainbow|robot|rocket|roller coaster|sandcastle|sandwich|scarecrow|scissors|shark|sheep|ship|shoe|skateboard|skeleton|snail|snake|snowman|sock|spider|spoon|star|strawberry|submarine|sun|sunflower|swing|sword|teapot|telescope|tent|tiger|toothbrush|tractor|traffic light|train|treasure chest|tree|trophy|turtle|umbrella|unicorn|vampire|volcano|watermelon|whale|windmill|witch|zebra`
  .split('|')

/** What counts as the same answer: capitals, spaces, punctuation and a leading "a" or "the" don't matter. */
const plain = (text: string) => text.toLowerCase().normalize('NFKD').replace(/^\s*(an?|the)\s+/, '').replace(/[^\p{L}\p{N}]/gu, '')
const digest = (salt: string, text: string) => toB64u(sha256(utf8(`sotto/v1/draw\n${salt}\n${plain(text)}`)).subarray(0, 12))

/**
 * Travels as the drawing's caption, so every device can check guesses by
 * itself. It hides the word from view only: someone determined could try the
 * whole word list, like looking at cards in the other games.
 */
export function wordClue(word: string) {
  const salt = toB64u(randomBytes(8))
  return `🎨 ${word.split(' ').map(w => w.length).join(' ')} · ${salt}.${digest(salt, word)}`
}

export interface Drawing {
  /** Letters in each word */
  letters: number[]
  over: boolean
  winner?: string
  /** The winning guess */
  guess?: string
  /** Known to everyone once it's over. The drawer needs it before then. */
  word?: string
}

/** Undefined for drawings from before words were chosen by the game. */
export function readDrawing(snap: Pick<Snap, 'mode' | 'caption' | 'from'>, notes: Pick<Note, 'id' | 'from' | 'text' | 'award'>[]): Drawing | undefined {
  const m = snap.mode === 'draw' && /^🎨 (\d{1,2}(?: \d{1,2}){0,3}) · ([\w-]{11})\.([\w-]{16})$/u.exec(snap.caption)
  if (!m) return
  const right = (text: string) => digest(m[2]!, text) === m[3]
  const d: Drawing = { letters: m[1]!.split(' ').map(Number), over: false, word: words.find(right) }
  for (const n of notes) {
    if (n.from === snap.from) {
      // The drawer can accept a near miss, or give up by saying the word.
      const accepted = n.award && notes.find(x => x.id === n.award && x.from !== snap.from && !x.award)
      if (accepted) return { ...d, over: true, winner: accepted.from, guess: accepted.id }
      if (!n.award && right(n.text)) return { ...d, over: true, word: d.word ?? n.text }
    } else if (!n.award && right(n.text)) return { ...d, over: true, winner: n.from, guess: n.id, word: d.word ?? n.text }
  }
  return d
}

/** A creative game with a winner, or one that was given up. */
export const snapOver = (s: Pick<Snap, 'mode' | 'caption' | 'from'>, notes: Note[] = []) =>
  readDrawing(s, notes)?.over ?? notes.some(n => n.from === s.from && !!n.award)

/** Other names for the same thing, so a right answer isn't refused. */
const also: Record<string, string[]> = {
  aeroplane: ['airplane', 'plane', 'aircraft'], backpack: ['rucksack'], bicycle: ['bike'], crocodile: ['alligator'],
  donut: ['doughnut'], 'fire engine': ['fire truck'], glasses: ['spectacles'], lollipop: ['lolly'], present: ['gift'], rabbit: ['bunny'],
}
const filler = new Set('a an and i id im is it its s maybe my of probably say some that thats the there think this'.split(' '))

/**
 * What to send for a guess. "It's a cat" and "cats" mean "cat", so that word is
 * sent. Every device, including older ones, then agrees who was right.
 */
export function tidyGuess(d: Drawing | undefined, text: string) {
  if (!d?.word) return text
  const said = text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w && !filler.has(w)).join('')
  const right = [d.word, ...(also[d.word] ?? [])].map(plain)
  return right.some(w => said === w || said === w + 's' || said === w + 'es') ? d.word : text
}

function edits(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++)
      next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)))
    row = next
  }
  return row[b.length]!
}

/** A wrong guess that deserves a hint: misspelt, or one word of two. */
export function nearly(d: Drawing, guess: string) {
  const word = d.word && plain(d.word), said = plain(guess)
  if (!word || !said || said === word) return false
  return edits(said, word) <= (word.length > 7 ? 2 : word.length > 3 ? 1 : 0) ||
    (d.word!.includes(' ') && d.word!.split(' ').includes(said))
}
