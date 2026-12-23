import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as Pointer } from 'react'
import { Back, cardName, Face, Suit } from './art'
import { sound, sparkler, wake } from './fx'
import { poses, sizes, tricksOf, type Frame, type Pose, type View, type Zone } from './layout'

/** How long the cards take to gather and shuffle, and to go round the table. */
export const GATHER = 900
const STEP = 60
const SWEEP = 1150

/** A random order for the cards. */
function mixed() {
  const list = Array.from({ length: 32 }, (_, i) => i)
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[list[i], list[j]] = [list[j]!, list[i]!]
  }
  return list
}

/**
 * All thirty cards, always there. Each has one place for the state of the game, and
 * flies there when that changes: dealing, playing, swapping and collecting are all the same thing.
 * `table` holds elements marked data-arena, data-tray and data-face="seat", which say where things go.
 */
export function Stage({ view: v, table, name, blocked, celebrate, ready }: {
  view: View
  table: HTMLElement
  name: (seat: number) => string
  /** Someone tapped a card they can't play. */
  blocked?: (card: number) => void
  celebrate?: boolean
  /** Told when the cards have been dealt, and when they are gathered up again. */
  ready?: (dealt: boolean) => void
}) {
  const [frame, setFrame] = useState<Frame>()
  const canvas = useRef<HTMLCanvasElement>(null)
  const fx = useRef<ReturnType<typeof sparkler>>(undefined)
  const measure = useCallback(() => {
    const root = table, arena = root.querySelector('[data-arena]')
    if (!arena) return
    const o = root.getBoundingClientRect(), a = arena.getBoundingClientRect()
    const faces = [0, 1, 2].map(i => {
      const b = root.querySelector(`[data-face="${i}"]`)?.getBoundingClientRect()
      return b ? { x: b.left + b.width / 2 - o.left, y: b.top + b.height / 2 - o.top } : { x: 0, y: 0 }
    })
    const tray = root.querySelector('[data-tray]')!.getBoundingClientRect()
    const next: Frame = { w: o.width, h: o.height, floor: tray.bottom - o.top, arena: { x: a.left - o.left, y: a.top - o.top, w: a.width, h: a.height }, faces }
    setFrame(f => (JSON.stringify(f) === JSON.stringify(next) ? f : next))
  }, [table])
  useLayoutEffect(() => {
    const root = table
    const fit = () => {
      const s = sizes(root.clientWidth, root.clientHeight)
      root.style.setProperty('--st-card', s.card + 'px')
      root.style.setProperty('--st-hand', s.hand + 'px')
      measure()
    }
    fit()
    const watch = new ResizeObserver(fit)
    watch.observe(root)
    root.querySelectorAll('[data-arena],[data-face],[data-tray]').forEach(e => watch.observe(e))
    return () => watch.disconnect()
  }, [table, measure])
  useLayoutEffect(measure) // names and scores can shift things

  // A hand opened part way through is simply there. A new one is gathered, shuffled and dealt.
  const [shown, setShown] = useState(() => (v.played.length || v.trump !== undefined ? v.deal : ''))
  const dealt = shown === v.deal
  useEffect(() => {
    if (dealt) return
    const timer = setTimeout(() => setShown(v.deal), GATHER)
    return () => clearTimeout(timer)
  }, [dealt, v.deal])
  useEffect(() => { ready?.(dealt) }, [dealt, ready])

  const full = v.trick.length === 3
  const last = v.played.at(-1)
  const [swept, setSwept] = useState<number | undefined>(() => (full ? last : undefined))
  const gone = full && swept === last
  useEffect(() => {
    if (!full || gone) return
    const timer = setTimeout(() => { setSwept(last); sound('sweep') }, SWEEP)
    return () => clearTimeout(timer)
  }, [full, gone, last])

  // The order on the page would otherwise give away face-down cards, so every deal gets a new one.
  const mix = useMemo(mixed, [v.deal]) // eslint-disable-line react-hooks/exhaustive-deps
  // Cards leave the pack one after another.
  const zones = useRef(new Map<number, Zone>())
  const delays = useRef(new Map<number, number>())
  const list = useMemo(() => {
    if (!frame) return []
    const all = poses(v, frame, dealt, gone, mix)
    const leaving = all.filter(p => zones.current.get(p.card) === 'deck' && (p.zone === 'hand' || p.zone === 'rival')).sort((a, b) => a.order - b.order)
    for (const p of all) if (zones.current.get(p.card) !== p.zone) delays.current.set(p.card, p.zone === 'pile' ? p.order * 40 : p.zone === 'deck' ? p.order * 6 : 0)
    leaving.forEach((p, i) => delays.current.set(p.card, i * STEP))
    if (leaving.length) sound('deal', leaving.length)
    for (const p of all) zones.current.set(p.card, p.zone)
    return all.sort((a, b) => mix[a.card]! - mix[b.card]!)
  }, [v, frame, dealt, gone, mix])

  useEffect(() => { fx.current = canvas.current ? sparkler(canvas.current) : undefined; return () => fx.current?.stop() }, [])
  const count = useRef(v.played.length)
  const latest = useRef({ frame, v })
  latest.current = { frame, v }
  useEffect(() => {
    if (v.played.length > count.current) sound('play')
    count.current = v.played.length
  }, [v.played.length])
  useEffect(() => {
    if (!gone) return
    const { frame: f, v: now } = latest.current
    const winner = tricksOf(now).at(-1)?.winner
    if (winner === undefined || !f) return
    const at = f.faces[winner]!
    const timer = setTimeout(() => { fx.current?.burst(at.x, at.y, winner === now.seat ? 38 : 16); if (winner === now.seat) sound('mine') }, 330)
    return () => clearTimeout(timer)
  }, [gone])
  const trump = useRef(v.trump)
  useEffect(() => {
    if (v.trump !== undefined && trump.current === undefined) sound('trump')
    trump.current = v.trump
  }, [v.trump])
  useEffect(() => { if (celebrate) { fx.current?.shower(); sound('win') } }, [celebrate])

  // Tap a card, or drag it on to the table.
  const drag = useRef<{ card: number; x: number; y: number; moved: boolean } | undefined>(undefined)
  const dragged = useRef(false)
  const down = (e: Pointer<HTMLButtonElement>, p: Pose) => {
    wake()
    dragged.current = false
    if (!v.can.has(p.card) || e.button) return
    drag.current = { card: p.card, x: e.clientX, y: e.clientY, moved: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const move = (e: Pointer<HTMLButtonElement>, p: Pose) => {
    const d = drag.current
    if (!d || d.card !== p.card) return
    const dx = e.clientX - d.x, dy = e.clientY - d.y
    if (!d.moved && Math.hypot(dx, dy) < 10) return
    d.moved = true
    e.currentTarget.classList.add('st-held')
    e.currentTarget.style.transform = place({ ...p, x: p.x + dx, y: p.y + dy, turn: Math.max(-14, Math.min(14, dx / 9)), scale: p.scale * 1.08 })
  }
  const up = (e: Pointer<HTMLButtonElement>, p: Pose) => {
    const d = drag.current
    drag.current = undefined
    if (!d?.moved) return
    dragged.current = true // the click that follows isn't a tap
    const el = e.currentTarget
    el.classList.remove('st-held')
    el.style.transform = place(p)
    if (e.type === 'pointerup' && d.y - e.clientY > 50) v.can.get(p.card)?.()
  }

  return (
    <>
      <div className={`st-stage ${dealt ? '' : 'st-shuffling'}`} role="group" aria-label="Cards">
        {list.map(p => {
          const ours = p.zone === 'hand', laid = p.zone === 'trick', can = ours && v.can.has(p.card)
          return (
            <button key={mix[p.card]} type="button" data-zone={p.zone} role={laid ? 'img' : undefined} aria-hidden={ours || laid ? undefined : true} tabIndex={ours ? 0 : -1}
              aria-label={ours ? cardName(p.card) : laid ? `${name(p.seat)}: ${cardName(p.card)}${p.best ? ', won the trick' : ''}` : undefined} aria-disabled={ours ? !can : undefined}
              className={`st-card ${can ? 'st-can' : ours && v.choosing ? 'st-dim' : ''} ${ours && v.fresh(p.card) ? 'st-fresh' : ''} ${p.best ? 'st-best' : ''} ${p.up ? '' : 'st-down'}`}
              style={{ transform: place(p), zIndex: p.z, '--d': (delays.current.get(p.card) ?? 0) + 'ms', '--side': p.order % 2 ? 1 : -1 } as CSSProperties}
              onPointerDown={e => down(e, p)} onPointerMove={e => move(e, p)} onPointerUp={e => up(e, p)} onPointerCancel={e => up(e, p)}
              onClick={() => { if (dragged.current) { dragged.current = false; return } if (can) v.can.get(p.card)!(); else if (ours && v.choosing) blocked?.(p.card) }}>
              <span className="st-lift"><span className="st-flip">{p.up && <Face c={p.card} />}<Back /></span></span>
            </button>
          )
        })}
      </div>
      <canvas ref={canvas} className="st-fx" aria-hidden />
      {v.trump !== undefined && dealt && !v.played.length && <span key={v.deal} className="st-herald" aria-hidden><Suit s={v.trump} /></span>}
    </>
  )
}
const place = (p: Pick<Pose, 'x' | 'y' | 'turn' | 'scale'>) => `translate3d(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px,0) translate(-50%,-50%) rotate(${p.turn.toFixed(1)}deg) scale(${p.scale.toFixed(3)})`
