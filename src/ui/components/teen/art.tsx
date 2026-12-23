import { memo } from 'react'
import { rankOf, suitOf } from './layout'

export const suitNames = ['Clubs', 'Diamonds', 'Hearts', 'Spades'] as const
const ranks = ['7', '8', '9', '10', 'J', 'Q', 'K', 'A']
const rankNames = ['7', '8', '9', '10', 'Jack', 'Queen', 'King', 'Ace']
export const cardName = (c: number) => `${rankNames[rankOf(c)]} of ${suitNames[suitOf(c)]}`

const paths = [
  'M50 6a21 21 0 0 0-18 32A21 21 0 1 0 45 67c-1 12-5 20-13 27h36c-8-7-12-15-13-27a21 21 0 1 0 13-29A21 21 0 0 0 50 6Z',
  'M50 4C60 22 72 37 86 50 72 63 60 78 50 96 40 78 28 63 14 50 28 37 40 22 50 4Z',
  'M50 93C28 72 7 55 7 33 7 18 18 8 30 8c9 0 16 5 20 13C54 13 61 8 70 8c12 0 23 10 23 25 0 22-21 39-43 60Z',
  'M50 5C40 24 9 37 9 60a20 20 0 0 0 36 11c-1 10-5 17-12 23h34c-7-6-11-13-12-23a20 20 0 0 0 36-11C91 37 60 24 50 5Z',
]
const isRed = (s: number) => s === 1 || s === 2
/** Drawn, not typed: some phones turn ♥ and ♠ characters into emoji. */
export const Suit = ({ s, className = '' }: { s: number; className?: string }) =>
  <svg viewBox="0 0 100 100" aria-hidden className={`st-suit ${isRed(s) ? 'st-red' : 'st-black'} ${className}`}><path d={paths[s]} /></svg>

const gold = '#c8983f', light = '#f3d994', line = '#3b1a14'

/** Court portraits in the manner of a Mughal miniature: a jewelled bust facing its suit. */
function Portrait({ r, s }: { r: number; s: number }) {
  const red = isRed(s)
  const [robe, shade, trim] = s === 2 ? ['#b3132b', '#7d0b1c', '#1d5a57'] : s === 1 ? ['#c4472c', '#8d2a18', '#22406e'] : s === 3 ? ['#22386b', '#142347', '#a3152a'] : ['#1f5a4c', '#113b31', '#a3152a']
  const skin = '#d79f74', dusk = '#b97e56', hair = '#24130f'
  return (
    <g>
      {/* halo */}
      <circle cx="40" cy="40" r="25" fill={light} opacity=".5" /><circle cx="40" cy="40" r="25" fill="none" stroke={gold} strokeWidth="1.2" />
      {Array.from({ length: 24 }, (_, i) => <line key={i} x1="40" y1="12.5" x2="40" y2="9.5" stroke={gold} strokeWidth="1.1" transform={`rotate(${i * 15} 40 40)`} />)}
      {r === 5 && <path d="M25 40c-2 16-5 25-7 35h44c-2-10-5-19-7-35 0-13-6-20-15-20s-15 7-15 20Z" fill={hair} />}
      {/* shoulders and robe */}
      <path d="M4 100c0-19 9-29 25-32l11 5 11-5c16 3 25 13 25 32Z" fill={robe} />
      <path d="M40 73 51 68c16 3 25 13 25 32H46Z" fill={shade} opacity=".7" />
      <path d="m29 68 11 14 11-14 3 2-14 21-14-21Z" fill={trim} stroke={gold} strokeWidth="1" />
      {[[15, 86], [22, 95], [65, 86], [58, 95], [12, 96], [68, 96]].map(([x, y]) => <path key={x} d={`M${x} ${y! - 3}l2.4 3-2.4 3-2.4-3Z`} fill={light} />)}
      {/* neck and face */}
      <path d="M34 58h12v11l-6 7-6-7Z" fill={dusk} />
      <path d="M28 40c0-10 5-15 12-15s12 5 12 15c0 12-5 21-12 21S28 52 28 40Z" fill={skin} />
      <path d="M40 25c7 0 12 5 12 15 0 12-5 21-12 21 5-6 7-12 7-21 0-8-2-13-7-15Z" fill={dusk} opacity=".55" />
      <path d="M31.500 38.500q3-2.200 6 0M42.500 38.500q3-2.200 6 0" stroke={line} strokeWidth="1.300" fill="none" strokeLinecap="round" />
      <ellipse cx="34.700" cy="42" rx="2.300" ry="1.500" fill="#fff" /><ellipse cx="45.300" cy="42" rx="2.300" ry="1.500" fill="#fff" />
      <circle cx="35" cy="42" r="1.350" fill={line} /><circle cx="45.600" cy="42" r="1.350" fill={line} />
      <path d="M40 42.500l-1.300 6h2.600" stroke="#8a5434" strokeWidth="1" fill="none" strokeLinejoin="round" />
      {r === 6 ? <>
        {/* king: beard, turban, aigrette */}
        <path d="M28 44c1 13 5 21 12 21s11-8 12-21c-2 5-5 7-7 7-2-2-8-2-10 0-2 0-5-2-7-7Z" fill={hair} />
        <path d="M37 53q3 1.800 6 0" stroke="#c4685a" strokeWidth="1.800" fill="none" strokeLinecap="round" />
        <path d="M24 37c-3-15 6-24 17-24s18 9 15 24c-9-6-23-6-32 0Z" fill={robe} /><path d="M25 33c9-9 20-14 29-12M26 27c7-7 15-11 22-11" stroke={light} strokeWidth="1.500" fill="none" />
        <path d="M24 37c9-6 23-6 32 0l-1 4c-9-5-21-5-30 0Z" fill={gold} />
        <path d="M40 30c-5-9-3-19 5-25 1 9 0 17-5 25Z" fill="#fff" stroke={gold} strokeWidth="1" /><circle cx="40" cy="32" r="3.400" fill={red ? '#1d7a5c' : '#c2182f'} stroke={light} strokeWidth="1.200" />
      </> : r === 5 ? <>
        {/* queen: parted hair, tikka, earrings, necklace */}
        <path d="M27 42c-1-14 4-20 13-20s14 6 13 20c-3-9-7-13-13-15-6 2-10 6-13 15Z" fill={hair} />
        <path d="M25 30c1-13 8-18 15-18s14 5 15 18c-8-7-22-7-30 0Z" fill={gold} /><path d="m27 24-3-10 8 6 3-11 5 9 5-9 3 11 8-6-3 10Z" fill={light} stroke={gold} strokeWidth="1" />
        <path d="M40 24v6" stroke={gold} strokeWidth="1.200" /><circle cx="40" cy="31.500" r="2" fill="#c2182f" />
        <path d="M37 53.500q3-1.800 6 0-3 3-6 0Z" fill="#b3132b" />
        {[27.500, 52.500].map(x => <g key={x}><circle cx={x} cy="50" r="2.200" fill={light} stroke={gold} /><path d={`M${x} 52v4`} stroke={gold} strokeWidth="1.600" /></g>)}
        <path d="M31 66q9 9 18 0" stroke={light} strokeWidth="2.400" strokeDasharray=".1 3" strokeLinecap="round" fill="none" />
      </> : <>
        {/* jack: curls, tilted cap and feather */}
        <path d="M27 48c-3-6-3-14 0-19h26c3 5 3 13 0 19-2-4-2-8-2-12H29c0 4 0 8-2 12Z" fill={hair} />
        <path d="M35 52.500q5-2.200 5 0 0-2.200 5 0" stroke={hair} strokeWidth="1.500" fill="none" strokeLinecap="round" /><path d="M37.500 55.500h5" stroke="#b3584c" strokeWidth="1.600" strokeLinecap="round" />
        <path d="M23 33C22 20 33 12 45 14c9 2 13 9 12 17-10-4-24-3-34 2Z" fill={robe} /><path d="M23 33c10-5 24-6 34-2l-.500 4c-10-4-23-3-33 2Z" fill={gold} />
        <path d="M50 20C52 9 61 4 70 6c-3 8-10 14-20 14Z" fill={trim} stroke={light} strokeWidth=".900" /><circle cx="50" cy="22" r="2.700" fill={light} stroke={gold} />
      </>}
    </g>
  )
}

/** Computer players: a queen, a king and a jack from the pack. */
export const Sitter = ({ n }: { n: number }) => (
  <svg viewBox="13 8 54 54" aria-hidden className="st-sitter"><rect width="100" height="100" fill="#f6e7c4" /><Portrait r={[5, 6, 4][n % 3]!} s={[2, 3, 0][n % 3]!} /></svg>
)

export const Face = memo(({ c }: { c: number }) => {
  const s = suitOf(c), r = rankOf(c)
  const court = r >= 4 && r <= 6
  return (
    <span className={`st-face ${isRed(s) ? 'st-red' : 'st-black'} ${court ? 'st-court' : ''}`}>
      <svg viewBox="0 0 100 140" aria-hidden>
        <rect x="4.500" y="4.500" width="91" height="131" rx="7" fill="none" stroke={gold} strokeWidth={r > 3 ? 1.6 : .8} opacity={r > 3 ? 1 : .55} />
        {court ? <g>
          <svg x="21" y="36" width="75" height="99.500" viewBox="0 0 80 100" preserveAspectRatio="xMidYMax slice"><Portrait r={r} s={s} /></svg>
          <path transform="translate(9 58) scale(.19)" d={paths[s]} fill="currentColor" />
        </g> : r === 7 ? <g>
          {Array.from({ length: 12 }, (_, i) => <path key={i} transform={`rotate(${i * 30} 58 88)`} d="M58 48c4 5 4 9 0 13-4-4-4-8 0-13Z" fill={light} stroke={gold} strokeWidth=".800" />)}
          <circle cx="58" cy="88" r="28.500" fill="#fffdf8" stroke={gold} strokeWidth="1.300" />
          <path transform="translate(37 67) scale(.42)" d={paths[s]} fill="currentColor" />
        </g> : <path transform="translate(34 68) scale(.58)" d={paths[s]} fill="currentColor" />}
      </svg>
      <b className={r === 3 ? 'ten' : ''}>{ranks[r]}</b>
    </span>
  )
})
export const Back = memo(() => <span className="st-back" />)

/** The gold inlay in the middle of the table. */
export const Inlay = () => (
  <svg className="st-inlay" viewBox="0 0 400 300" preserveAspectRatio="xMidYMid meet" aria-hidden>
    <g fill="none" stroke="currentColor">
      <ellipse cx="200" cy="150" rx="186" ry="134" strokeWidth="1.500" /><ellipse cx="200" cy="150" rx="178" ry="126" strokeWidth=".700" />
      <ellipse cx="200" cy="150" rx="150" ry="100" strokeWidth=".700" />
      {Array.from({ length: 28 }, (_, i) => {
        const a = (i / 28) * Math.PI * 2
        return <path key={i} strokeWidth="1" transform={`translate(${200 + Math.cos(a) * 164} ${150 + Math.sin(a) * 113}) rotate(${(a * 180) / Math.PI + 90})`} d="M-13 5C-8-7 8-7 13 5M0-6c4 4 4 8 0 12-4-4-4-8 0-12" />
      })}
    </g>
  </svg>
)
