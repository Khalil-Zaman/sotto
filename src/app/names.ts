const ADJECTIVES = [
  'Amber', 'Brave', 'Calm', 'Clever', 'Cosmic', 'Curious', 'Gentle', 'Golden', 'Happy', 'Jolly',
  'Kind', 'Lucky', 'Mellow', 'Misty', 'Nimble', 'Quiet', 'Rapid', 'Rosy', 'Silver', 'Sunny',
  'Swift', 'Velvet', 'Witty', 'Zesty',
]
const ANIMALS: Array<[string, string]> = [
  ['Otter', '🦦'], ['Fox', '🦊'], ['Panda', '🐼'], ['Koala', '🐨'], ['Tiger', '🐯'], ['Owl', '🦉'],
  ['Penguin', '🐧'], ['Frog', '🐸'], ['Whale', '🐳'], ['Octopus', '🐙'], ['Turtle', '🐢'], ['Bee', '🐝'],
  ['Hedgehog', '🦔'], ['Lion', '🦁'], ['Rabbit', '🐰'], ['Dolphin', '🐬'], ['Parrot', '🦜'], ['Sloth', '🦥'],
]

export const AVATAR_COLORS = ['#0f766e', '#2563eb', '#7c3aed', '#db2777', '#ea580c', '#ca8a04', '#16a34a', '#475569']

export const AVATAR_EMOJIS = [
  '🦦', '🦊', '🐼', '🐨', '🐯', '🦉', '🐧', '🐸', '🐳', '🐙', '🐢', '🐝', '🦔', '🦁', '🐰', '🐬', '🦜', '🦥',
  '🌵', '🌻', '🍄', '🌈', '⭐', '🔥', '🎈', '🎧', '🚀', '⚽', '🎨', '🍕',
]

const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!

export function randomProfile() {
  const [animal, emoji] = pick(ANIMALS)
  return { name: `${pick(ADJECTIVES)} ${animal}`, emoji, color: pick(AVATAR_COLORS) }
}
