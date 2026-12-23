import { useEffect, useState } from 'react'
import { appBaseUrl, buildInviteLink, parseInviteHash } from '../../app/invite'
import { AVATAR_COLORS, AVATAR_EMOJIS } from '../../app/names'
import { LIMITS } from '../../protocol/schema'
import type { Profile } from '../../storage/types'
import { useController, useSnapshot } from '../context'
import { navigate } from '../router'
import { Avatar, Button, Sheet } from './common'
import { CopyIcon, LockIcon, ShareIcon } from './icons'

export function InviteSheet({ roomId, open, onClose }: { roomId: string; open: boolean; onClose: () => void }) {
  const controller = useController()
  const snap = useSnapshot()
  const [copied, setCopied] = useState(false)
  const room = snap.rooms.find((r) => r.id === roomId)
  const invite = controller.inviteFor(roomId)
  if (!invite || !room) return null
  const link = buildInviteLink(appBaseUrl(), invite)
  const canShare = typeof navigator.share === 'function'

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      window.prompt('Copy this invite link', link)
    }
  }
  const share = async () => {
    try {
      await navigator.share({ title: `Join ${room.title} on Sotto`, url: link })
    } catch {
      // user cancelled
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title={`Add people${room.hasExplicitTitle ? ` to ${room.title}` : ''}`}>
      {room.locked && !room.admin ? (
        <p className="text-[15px] text-slate-600 dark:text-slate-300">This chat is locked. Only admins can add people.</p>
      ) : <>
      <Contacts roomId={roomId} />
      {room.locked ? (
        <p className="text-[15px] text-slate-600 dark:text-slate-300">
          This chat is locked, so invite links are off. To add someone who isn’t listed here, unlock it in Chat details first.
        </p>
      ) : <>
      <p className="mb-3 text-[15px] text-slate-600 dark:text-slate-300">
        Or send this link to the people you want in <strong className="text-slate-900 dark:text-white">{room.title}</strong>.
        They tap it and they're in, with no sign-up.
      </p>
      <div
        className="mb-4 rounded-xl bg-slate-100 p-3 font-mono text-xs break-all text-slate-700 select-all dark:bg-ink-900 dark:text-slate-300"
        data-testid="invite-link"
      >
        {link}
      </div>
      <div className="flex gap-2">
        <Button onClick={copy} className="flex-1" variant={canShare ? 'secondary' : 'primary'}>
          <CopyIcon size={18} /> {copied ? 'Copied' : 'Copy link'}
        </Button>
        {canShare && (
          <Button onClick={share} className="flex-1">
            <ShareIcon size={18} /> Share
          </Button>
        )}
      </div>
      <p className="mt-4 flex gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
        <LockIcon size={18} className="mt-0.5 shrink-0" />
        <span>
          The link is the key. Anyone who has it can read this chat and join. Share it only with people you trust,
          ideally in a private message. It stops working when an admin removes someone or locks the chat.
        </span>
      </p>
      </>}
      </>}
    </Sheet>
  )
}

/** People we already share another chat with. No link needed. */
function Contacts({ roomId }: { roomId: string }) {
  const controller = useController()
  const [asked, setAsked] = useState<Record<string, 'busy' | 'done' | 'failed'>>({})
  const people = controller.contacts(roomId)
  if (!people.length) return null
  const add = async (person: (typeof people)[number]) => {
    setAsked(a => ({ ...a, [person.pub]: 'busy' }))
    const result = await controller.addPerson(roomId, person).then(() => 'done' as const, () => 'failed' as const)
    setAsked(a => ({ ...a, [person.pub]: result }))
  }
  return (
    <section aria-label="People you know" className="mb-4">
      <p className="mb-1 text-[15px] text-slate-600 dark:text-slate-300">From your other chats. They’ll be asked if they want to join.</p>
      <ul className="max-h-60 divide-y divide-slate-900/5 overflow-y-auto dark:divide-white/5">
        {people.map(p => (
          <li key={p.pub} className="flex items-center gap-3 py-2">
            <Avatar emoji={p.emoji} color={p.color} size={36} />
            <span className="min-w-0 flex-1 truncate font-medium text-slate-900 dark:text-slate-100">{p.name}</span>
            {asked[p.pub] === 'done' ? <span role="status" className="px-3 text-sm font-semibold text-emerald-700 dark:text-emerald-400">Asked</span> :
              <Button variant="secondary" disabled={asked[p.pub] === 'busy'} onClick={() => void add(p)}>
                {asked[p.pub] === 'failed' ? 'Try again' : 'Add'}<span className="sr-only"> {p.name}</span>
              </Button>}
          </li>
        ))}
      </ul>
    </section>
  )
}

export function NewChatSheet({
  open,
  onClose,
  onCreated,
}: {
  open: boolean
  onClose: () => void
  onCreated: (roomId: string) => void
}) {
  const controller = useController()
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [link, setLink] = useState('')
  const [bad, setBad] = useState(false)
  const join = async () => {
    const at = link.indexOf('#join=')
    const invite = at < 0 ? null : parseInviteHash(link.slice(at).trim())
    if (!invite) return setBad(true)
    setBusy(true)
    try {
      const roomId = await controller.joinInvite(invite)
      onClose()
      navigate({ name: 'chat', roomId })
    } finally {
      setBusy(false)
    }
  }
  const create = async () => {
    setBusy(true)
    try {
      const { roomId } = await controller.createRoom(title)
      void controller.requestPersistence()
      onCreated(roomId)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Sheet open={open} onClose={onClose} title="New chat">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void create()
        }}
      >
        <label className="mb-1 block text-sm font-medium text-slate-600 dark:text-slate-300" htmlFor="chat-title">
          Chat name <span className="font-normal text-slate-400">(optional)</span>
        </label>
        <input
          id="chat-title"
          value={title}
          maxLength={LIMITS.roomTitleChars}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="e.g. Weekend plans"
          className="mb-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 text-base text-slate-900 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 dark:border-white/10 dark:bg-ink-900 dark:text-white"
        />
        <p className="mb-5 text-sm text-slate-500 dark:text-slate-400">
          Share the link with your group. Anyone with it can join and read past messages.
        </p>
        <Button type="submit" className="w-full" disabled={busy}>
          Create and get invite link
        </Button>
      </form>
      <form className="mt-5 border-t border-slate-400/25 pt-4" onSubmit={(e) => { e.preventDefault(); void join() }}>
        <label className="mb-1 block text-sm font-medium text-slate-600 dark:text-slate-300" htmlFor="invite-paste">
          Or paste an invite link
        </label>
        <div className="flex gap-2">
          <input id="invite-paste" className="room-input min-w-0 flex-1" value={link} onChange={(e) => { setLink(e.target.value); setBad(false) }}
            autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={2000} />
          <Button type="submit" variant="secondary" disabled={busy || !link.trim()}>Join</Button>
        </div>
        {bad && <p role="alert" className="mt-2 text-sm text-red-600">That invite link is incomplete. Copy it again.</p>}
      </form>
      <Button variant="ghost" className="mt-3 w-full" onClick={() => { onClose(); navigate({ name: 'import' }) }}>Import a WhatsApp chat</Button>
    </Sheet>
  )
}

export function ProfileSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const controller = useController()
  const snap = useSnapshot()
  const current = snap.self?.profile
  const [draft, setDraft] = useState<Profile | null>(null)
  useEffect(() => {
    if (open && current) setDraft(current)
  }, [open, current])
  if (!draft) return null
  const valid = draft.name.trim().length > 0
  const save = async () => {
    if (!valid) return
    await controller.updateProfile({ ...draft, name: draft.name.trim() })
    onClose()
  }
  return (
    <Sheet open={open} onClose={onClose} title="Your profile">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <div className="mb-4 flex justify-center">
          <Avatar emoji={draft.emoji} color={draft.color} size={84} />
        </div>
        <label className="mb-1 block text-sm font-medium text-slate-600 dark:text-slate-300" htmlFor="profile-name">
          Name
        </label>
        <input
          id="profile-name"
          value={draft.name}
          maxLength={LIMITS.displayNameChars}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          className="mb-4 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 text-base text-slate-900 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 dark:border-white/10 dark:bg-ink-900 dark:text-white"
        />
        <fieldset className="mb-4">
          <legend className="mb-2 text-sm font-medium text-slate-600 dark:text-slate-300">Avatar</legend>
          <div className="grid grid-cols-8 gap-1">
            {AVATAR_EMOJIS.map((e) => (
              <button
                key={e}
                type="button"
                aria-label={`Avatar ${e}`}
                aria-pressed={draft.emoji === e}
                onClick={() => setDraft({ ...draft, emoji: e })}
                className={`flex aspect-square items-center justify-center rounded-xl text-2xl transition ${draft.emoji === e ? 'bg-brand-100 ring-2 ring-brand-600 dark:bg-brand-800/40' : 'hover:bg-slate-100 dark:hover:bg-white/5'}`}
              >
                {e}
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset className="mb-6">
          <legend className="mb-2 text-sm font-medium text-slate-600 dark:text-slate-300">Colour</legend>
          <div className="flex flex-wrap gap-2">
            {AVATAR_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Colour ${c}`}
                aria-pressed={draft.color === c}
                onClick={() => setDraft({ ...draft, color: c })}
                className={`h-10 w-10 rounded-full transition ${draft.color === c ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-white dark:ring-offset-ink-800' : ''}`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
        </fieldset>
        <Button type="submit" className="w-full" disabled={!valid}>
          Save
        </Button>
      </form>
    </Sheet>
  )
}
