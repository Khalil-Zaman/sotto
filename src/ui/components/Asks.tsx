import { useState } from 'react'
import { useController, useSnapshot } from '../context'
import { navigate } from '../router'
import { Button, Sheet } from './common'

/** Someone we know wants to add us to a chat. Joining connects us to the people in it, so ask first. */
export function Asks({ via }: { via?: string }) {
  const controller = useController()
  const { asks } = useSnapshot()
  const [busy, setBusy] = useState(false)
  return asks.filter(ask => !via || ask.via === via).map(ask => (
    <section key={ask.id} aria-label="Chat invitation" className="m-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-900/5 dark:bg-ink-800 dark:ring-white/5">
      <p className="mb-3 text-[15px] text-slate-800 dark:text-slate-100">
        <strong>{ask.from}</strong> wants to add you to {ask.title ? <strong>{ask.title}</strong> : 'another chat'}.
      </p>
      <div className="flex gap-2">
        <Button variant="secondary" className="flex-1" disabled={busy} onClick={() => void controller.answer(ask.id, false)}>Not now</Button>
        <Button className="flex-1" disabled={busy} onClick={() => {
          setBusy(true)
          void controller.answer(ask.id, true).then(roomId => { if (roomId) navigate({ name: 'chat', roomId }) }).finally(() => setBusy(false))
        }}>Join</Button>
      </div>
    </section>
  ))
}

/** A link for a chat we're in, with a key we haven't been given. */
export function Relink() {
  const controller = useController()
  const { relink } = useSnapshot()
  return (
    <Sheet open={!!relink} onClose={() => void controller.answerRelink(false)} title={`Use this link for ${relink?.title}?`}>
      <p className="mb-5 text-[15px] text-slate-600 dark:text-slate-300">
        You’re already in this chat, but the link is for a newer version of it. Use it if you stopped getting messages, and only if someone you trust there sent it to you.
      </p>
      <div className="flex gap-2">
        <Button variant="secondary" className="flex-1" onClick={() => void controller.answerRelink(false)}>Cancel</Button>
        <Button className="flex-1" onClick={() => void controller.answerRelink(true)}>Use link</Button>
      </div>
    </Sheet>
  )
}
