import { useState } from 'react'
import { canMove, colors, gameStatus, type StrategyRound } from '../../messaging/games'
import { boardMove, resignText, square, type BoardKind, type Step } from '../../protocol/boards'

const names: Record<string, string> = {
  k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn', m: 'checker',
}

const crown = 'M10 17l4 12h12l4-12-7 5-3-8-3 8z'
const shapes: Record<string, string> = {
  p: 'M13 30Q13 26 17 21L17 18A6 6 0 1 1 23 18L23 21Q27 26 27 30Z',
  r: 'M11 30L14 17 10 14V7H15V11H18V7H22V11H25V7H30V14L26 17 29 30Z',
  b: 'M12 30Q16 27 16 23Q5 17 20 6L23 9 18 16 20 18 25 11Q33 19 24 23Q24 27 28 30Z',
  n: 'M10 30Q11 24 20 19L22 14 14 20Q10 23 7 18L14 9 15 5 20 8Q32 9 30 30Z',
  q: 'M12 30L6 11 14 18 13 8 18 16 20 6 22 16 27 8 26 18 34 11 28 30Z',
  k: 'M13 30Q3 13 13 13Q16 13 20 19Q24 13 27 13Q37 13 27 30Z',
}

export function Token({ kind, piece }: { kind: BoardKind; piece: string }) {
  const first = piece === piece.toUpperCase()
  const type = piece.toLowerCase()
  const fill = first ? '#fff8e6' : '#1a2932'
  const line = first ? '#23393e' : '#fff5dc'
  return <svg aria-hidden="true" viewBox="0 0 40 40" className="h-full w-full drop-shadow-sm"
    fill={fill} stroke={line} strokeWidth="1.45" strokeLinejoin="round" strokeLinecap="round">
    {kind === 'checkers' ? <>
      <circle cx="20" cy="21" r="16" fill={first ? '#8c3026' : '#bda97e'} stroke="#263b37" />
      <circle cx="20" cy="18.5" r="15" fill={first ? '#e95742' : '#fff4d7'} stroke="#263b37" />
      <circle cx="20" cy="18.5" r="11.7" stroke={first ? '#942c21' : '#b49056'} fill="none" />
      {type === 'k' && <path d={crown} transform="translate(0 -3)" fill="#efb439" stroke="#5e3b12" />}
    </> : <>
      {type === 'k' && <path d="M20 5V19M16 9H24" strokeWidth="3.5" />}
      <path d={shapes[type]} />
      {type === 'n' && <circle cx="16" cy="12" r="1.2" fill={line} stroke="none" />}
      {type === 'q' && [[6,11],[13,8],[20,6],[27,8],[34,11]].map(([x,y]) =>
        <circle key={x} cx={x} cy={y} r="1.6" />)}
      {type === 'r' && <path d="M14 17H26" />}
      {type === 'k' && <path d="M20 5V18M16 9H24" stroke={fill} strokeWidth="1.7" />}
      <path d="M12 29H28L32 34V35H8V34Z" />
    </>}
  </svg>
}

export function StrategyBoard({ round, self, name, busy, send }: {
  round: StrategyRound; self: string; name: (pub: string) => string; busy: boolean; send: (text: string) => void
}) {
  const { position: pos, kind, players } = round
  const [selected, select] = useState<number | undefined>(pos.forced)
  const [promotion, promote] = useState<Step[]>([])
  const [confirm, setConfirm] = useState(false)
  const [stuck, setStuck] = useState(false)
  const seat = players.indexOf(self)
  const flipped = seat === 1 || (players.length === 1 && seat < 0)
  const enabled = !busy && !confirm && canMove(round, self)
  const options = pos.legal.filter(m => m.from === selected)
  const sides = colors[kind]
  const move = (m: Step) => {
    promote([])
    send(boardMove(kind, m))
  }
  const status = gameStatus(round, self, name)
  const jump = kind === 'checkers' && pos.legal[0]?.capture
  const hint = pos.result ? 'Game over' : confirm ? 'Resigning gives your opponent the win.' :
    !enabled ? seat >= 0 ? 'Waiting for a move' : players.length === 1 ? `You can join after ${name(players[0]!)}’s first move.` : 'Watching' :
    stuck && pos.check !== undefined ? 'You’re in check. Move your king, block the check or take the piece.' :
    stuck && !jump && pos.forced === undefined ? 'That piece can’t move right now.' :
    pos.forced !== undefined ? 'Finish the jump with the same piece.' :
    jump ? 'You must capture. Move a highlighted piece.' :
    selected === undefined ? 'Tap a piece to see its moves.' : 'Choose a destination.'
  return <>
    <div className="flex items-center gap-3 text-sm">
      {[flipped ? 1 : 0, flipped ? 0 : 1].map(i => (
        <div key={i} className="flex min-w-0 flex-1 items-center gap-2">
          <span className="size-8 shrink-0"><Token kind={kind} piece={kind === 'chess' ? i ? 'k' : 'K' : i ? 'm' : 'M'} /></span>
          <div className="min-w-0">
            <div className="truncate font-bold">{players[i] ? name(players[i]!) : 'Open seat'}</div>
            <div className="text-xs text-slate-600 dark:text-slate-300">{sides[i]}{pos.side === i && !pos.result && ' · To move'}</div>
          </div>
        </div>
      ))}
    </div>
    <p className="my-3 text-center font-bold" role="status">{status}</p>
    <div className="strategy-board game-board mx-auto" role="group" aria-label={kind === 'chess' ? 'Chess board' : 'Checkers board'}>
      {pos.cells.map((_, n) => {
        const i = flipped ? 63 - n : n
        const p = pos.cells[i]!
        const moves = options.filter(m => m.to === i)
        const start = pos.legal.some(m => m.from === i)
        const own = !!p && (p === p.toUpperCase()) === (pos.side === 0)
        const active = i === selected
        const last = i === pos.last?.from || i === pos.last?.to
        const label = p ? sides[p === p.toUpperCase() ? 0 : 1] + ' ' + names[p.toLowerCase()] : 'empty'
        const dark = (Math.floor(i / 8) + i) % 2
        return <button key={i} type="button" aria-pressed={active}
          aria-label={square(i) + ', ' + label + (moves.length ? moves[0]!.capture ? ', capture' : ', move here' : '')}
          disabled={!enabled || !!promotion.length || (!own && !moves.length)}
          className={['strategy-cell', dark && 'deep', last && 'recent', active && 'chosen',
            pos.check === i && 'checked', enabled && jump && start && 'must-jump'].filter(Boolean).join(' ')}
          onClick={() => {
            setStuck(!start && !moves.length)
            if (moves.length > 1) promote(moves)
            else if (moves[0]) move(moves[0])
            else select(active || !start ? pos.forced : i)
          }}>
          {p && <Token piece={p} kind={kind} />}
          {moves.length > 0 && <span className={moves[0]!.capture ? 'board-capture' : 'board-dot'} />}
          {n % 8 === 0 && <small className="top-0 left-0.5">{square(i)[1]}</small>}
          {n >= 56 && <small className="bottom-0 right-0.5">{square(i)[0]}</small>}
        </button>
      })}
    </div>
    {promotion.length ? <><p className="mt-2 text-center text-sm">Choose a piece.</p><div className="mt-2 flex items-center justify-between gap-1" role="group" aria-label="Choose promotion">
      {promotion.map(m => <button key={m.promotion} className="size-12 rounded-lg bg-brand-700" disabled={busy}
        aria-label={'Promote to ' + names[m.promotion!]} onClick={() => move(m)}>
        <Token kind="chess" piece={pos.side ? m.promotion! : m.promotion!.toUpperCase()} />
      </button>)}
      <button className="p-2 text-sm font-semibold" onClick={() => promote([])}>Cancel</button>
    </div></> : <p className="mt-2 text-center text-sm">{hint}</p>}
    <div className="mt-1 flex items-center justify-between gap-2 text-sm text-slate-600 dark:text-slate-300">
      <span>{pos.last && 'Last move · ' + square(pos.last.from) + '–' + square(pos.last.to)}</span>
      {!pos.result && seat >= 0 && players.length === 2 && (confirm ? <div className="flex gap-4">
        <button className="py-2" onClick={() => setConfirm(false)}>Cancel</button>
        <button className="py-2 font-bold text-rose-600 dark:text-rose-300" disabled={busy} onClick={() => send(resignText)}>Confirm resignation</button>
      </div> : <button className="py-2" onClick={() => setConfirm(true)}>Resign</button>)}
    </div>
    <details className="mt-2 text-sm">
      <summary className="cursor-pointer font-semibold">House rules</summary>
      <p className="pt-2">{kind === 'chess'
        ? 'White starts. Castle by moving the king two squares. En passant and all four promotions are available. Checkmate wins. Stalemate, insufficient material, threefold repetition and the 50-move rule end in a draw.'
        : 'Red starts. Move diagonally forward on dark squares. Captures are mandatory. Keep jumping with the same piece until it cannot jump again or is crowned. Kings also move backward. Win by leaving your opponent no move. Threefold repetition or 40 turns each without a capture or a man moving ends in a draw.'}</p>
    </details>
  </>
}
