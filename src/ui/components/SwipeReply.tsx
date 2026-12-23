import { useEffect, useRef, type ReactNode } from 'react'
import { ReplyIcon } from './icons'

const enough = 56

/** Drag a message to the right to reply to it. Up and down still scrolls. */
export function SwipeReply({ onReply, className = '', children, ...rest }: {
  onReply?: () => void; className?: string; children: ReactNode; 'data-testid'?: string
}) {
  const row = useRef<HTMLDivElement>(null)
  const icon = useRef<HTMLSpanElement>(null)
  const latest = useRef(onReply)
  latest.current = onReply
  const on = !!onReply

  useEffect(() => {
    const el = row.current
    if (!el || !on) return
    let from: { id: number; x: number; y: number; at: number } | undefined
    let far = 0
    let swiping = false
    let swiped = false
    const place = (x: number, settle: boolean) => {
      const body = el.lastElementChild as HTMLElement
      const ease = settle ? 'transform .18s ease-out, opacity .18s ease-out' : 'none'
      body.style.transition = icon.current!.style.transition = ease
      body.style.transform = x ? `translateX(${x}px)` : ''
      const shown = Math.min(1, x / enough)
      icon.current!.style.opacity = String(shown)
      icon.current!.style.transform = `scale(${.5 + shown / 2})`
    }
    const start = (e: TouchEvent) => {
      const t = e.changedTouches[0]!
      if (e.touches.length > 1) return end()
      swiped = false
      from = { id: t.identifier, x: t.clientX, y: t.clientY, at: Date.now() }
    }
    const move = (e: TouchEvent) => {
      const t = from && [...e.changedTouches].find(t => t.identifier === from!.id)
      if (!from || !t) return
      const [x, y] = [t.clientX - from.x, t.clientY - from.y]
      if (!swiping) {
        if (Math.hypot(x, y) < 8) return
        // Anything but clearly sideways, to the right, is a scroll. After a long press the menu is open.
        if (x < Math.abs(y) * 1.5 || Date.now() - from.at > 400) { from = undefined; return }
        swiping = swiped = true
      }
      e.preventDefault()
      const now = Math.max(0, x - 8)
      if (now >= enough && far < enough) navigator.vibrate?.(10)
      far = now
      place(now <= enough ? now : enough + (now - enough) / 4, false)
    }
    const end = (e?: TouchEvent) => {
      const reply = swiping && far >= enough && e?.type === 'touchend'
      if (swiping) place(0, true)
      from = undefined
      swiping = false
      far = 0
      if (reply) latest.current?.()
    }
    const click = (e: MouseEvent) => {
      if (!swiped) return
      swiped = false
      e.stopPropagation()
      e.preventDefault()
    }
    el.addEventListener('touchstart', start, { passive: true })
    el.addEventListener('touchmove', move, { passive: false })
    el.addEventListener('touchend', end)
    el.addEventListener('touchcancel', end)
    el.addEventListener('click', click, true)
    return () => {
      el.removeEventListener('touchstart', start)
      el.removeEventListener('touchmove', move)
      el.removeEventListener('touchend', end)
      el.removeEventListener('touchcancel', end)
      el.removeEventListener('click', click, true)
    }
  }, [on])

  return (
    <div ref={row} className={`relative ${on ? 'touch-pan-y' : ''}`} {...rest}>
      {on && <span ref={icon} aria-hidden className="absolute top-1/2 left-1 grid size-8 -translate-y-1/2 place-items-center rounded-full bg-brand-700 text-white opacity-0">
        <ReplyIcon size={18} />
      </span>}
      <div className={className}>{children}</div>
    </div>
  )
}
