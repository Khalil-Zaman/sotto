import { useEffect, useState } from 'react'
import { destinations, media, provider, pushOrigin } from '../../app/mailConfig'
import { safetyCode } from '../../crypto/identity'
import { deviceCompatibility } from '../../messaging/compatibility'
import { LIMITS } from '../../protocol/schema'
import { useController, useSnapshot } from '../context'
import { goBack, navigate } from '../router'
import { Advanced, Avatar, Button, IconButton, Section, Sheet, TopBar } from '../components/common'
import { BackIcon, LockIcon, ShareIcon, ShieldIcon, TrashIcon } from '../components/icons'
import { InviteSheet } from '../components/sheets'
import { MemberSheet, why } from '../components/MemberSheet'

export function RoomInfoScreen({ roomId }: { roomId: string }) {
  const snap = useSnapshot()
  const controller = useController()
  const room = snap.rooms.find((r) => r.id === roomId)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [codes, setCodes] = useState<Record<string, string>>({})
  const [title, setTitle] = useState('')
  const [editing, setEditing] = useState(false)
  const [inviteOpen, setInviteOpen] = useState(false)
  const [member, setMember] = useState<string>()
  const [locking, setLocking] = useState(false)
  const [lockFailed, setLockFailed] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)

  const pubs = room?.members.map((m) => m.pub).join(',') ?? ''
  useEffect(() => {
    let cancelled = false
    void Promise.all(pubs.split(',').filter(Boolean).map(async (p) => [p, await safetyCode(p)] as const)).then((pairs) => {
      if (!cancelled) setCodes(Object.fromEntries(pairs))
    })
    return () => {
      cancelled = true
    }
  }, [pubs])

  if (!room) {
    navigate({ name: 'home' }, { replace: true })
    return null
  }
  const engine = controller.engine(roomId)
  const status = controller.mailboxStatus(roomId)
  const notifiable = pushOrigin && controller.offlineDelivery(roomId) ?
    new Set(engine?.getRoom().pushTargets?.filter(t => t.sub).map(t => t.from)) : undefined
  const connection = snap.status[roomId]
  const compatibility = connection && deviceCompatibility(room, connection)

  return (
    <div className="h-app flex flex-col bg-slate-50 dark:bg-ink-900">
      <TopBar>
        <IconButton label="Back" onClick={() => goBack({ name: 'chat', roomId })}>
          <BackIcon />
        </IconButton>
        <h1 className="flex-1 truncate px-1 text-lg font-semibold text-slate-900 dark:text-white">Chat details</h1>
      </TopBar>
      <main className="pl-safe pr-safe pb-safe flex-1 overflow-y-auto">
        <div className="mx-auto max-w-xl px-4 py-5">
          <Section title={`Members · ${room.members.length}`}>
            <ul className="divide-y divide-slate-900/5 dark:divide-white/5">
              {room.members.map((m) => (
                <li key={m.pub}>
                  <button type="button" disabled={m.isSelf || room.out} onClick={() => setMember(m.pub)} aria-label={m.isSelf ? undefined : `${m.name}, options`}
                    className="flex w-full items-center gap-3 py-3 text-left">
                    <Avatar emoji={m.emoji} color={m.color} size={40} online={m.online} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 text-[15px] font-medium text-slate-900 dark:text-slate-100">
                        <span className="truncate">{m.name}</span>
                        {m.isSelf && <span className="shrink-0 text-slate-500">(you)</span>}
                      </span>
                      <span className="block font-mono text-xs tracking-wider text-slate-500" title="Safety code">
                        {codes[m.pub] ?? '…'}
                      </span>
                      {!m.isSelf && notifiable && <span className="block text-xs text-slate-500 dark:text-slate-400">
                        {notifiable.has(m.pub) ? 'Gets notifications' : 'Notifications off'}
                      </span>}
                      {m.nameClash && (
                        <span className="block text-xs text-amber-700 dark:text-amber-300">
                          Another member uses this name. Compare safety codes.
                        </span>
                      )}
                    </span>
                    {m.admin && <span className="shrink-0 rounded-full bg-brand-100 px-2 py-0.5 text-xs font-semibold text-brand-800 dark:bg-brand-800/40 dark:text-brand-100">Admin</span>}
                    {!m.isSelf && (
                      <span className={`shrink-0 text-xs ${m.online ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}`}>
                        {m.online ? 'online' : m.inactive ? 'inactive' : 'offline'}
                      </span>
                    )}
                  </button>
                </li>
              ))}
              {room.invited.map(p => (
                <li key={p.pub} className="flex items-center gap-3 py-3 text-[15px] text-slate-600 dark:text-slate-300">
                  <Avatar emoji="✉️" color="#64748b" size={40} />
                  <span className="min-w-0 flex-1 truncate">{p.name}</span>
                  <span className="shrink-0 text-xs">Asked to join</span>
                </li>
              ))}
            </ul>
            {room.members.some(m => m.inactive) && <p className="border-t border-slate-900/5 py-3 text-xs text-slate-500 dark:border-white/5 dark:text-slate-400">
              Delivered and Read don’t wait for inactive members. They can still open this chat, and count again if they return.
            </p>}
            {!room.out && (!room.locked || room.admin) && <div className="border-t border-slate-900/5 py-2 dark:border-white/5">
              <Button variant="ghost" className="w-full" onClick={() => setInviteOpen(true)}>
                <ShareIcon size={18} /> Add people
              </Button>
            </div>}
          </Section>

          {!room.out && (room.admin || room.locked) && <Section title="Who can join">
            <div className="flex items-center gap-3 py-3 text-sm text-slate-600 dark:text-slate-300">
              <LockIcon size={20} className="shrink-0" />
              <p className="flex-1">{room.locked ? 'Locked. Only admins can add people.' : 'Anyone with the invite link.'}</p>
              {room.admin && <Button variant="secondary" disabled={locking} onClick={() => {
                setLocking(true)
                setLockFailed('')
                void controller.manage(room.id, e => e.setLocked(!room.locked)).catch(e => setLockFailed(why(e))).finally(() => setLocking(false))
              }}>{room.locked ? 'Unlock' : 'Lock chat'}</Button>}
            </div>
            {room.admin && !room.locked && <p className="pb-3 text-xs text-slate-500 dark:text-slate-400">
              Locking turns off every invite link, including ones already sent. {controller.offlineDelivery(room.id) ? 'Everyone here stays.' :
                'Offline delivery is off here, so anyone who isn’t online right now will need adding again.'}
            </p>}
            {lockFailed && <p role="alert" className="pb-3 text-sm text-red-600">{lockFailed}</p>}
          </Section>}

          <Section title="Chat name">
            {editing ? (
              <form
                className="flex gap-2 py-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  void engine?.setTitle(title).then(() => setEditing(false))
                }}
              >
                <input
                  autoFocus
                  aria-label="Chat name"
                  value={title}
                  maxLength={LIMITS.roomTitleChars}
                  onChange={(e) => setTitle(e.target.value)}
                  className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-base outline-none focus:border-brand-600 dark:border-white/10 dark:bg-ink-900 dark:text-white"
                />
                <Button type="submit">Save</Button>
              </form>
            ) : (
              <button
                type="button"
                disabled={room.out}
                className="flex min-h-12 w-full items-center justify-between py-2 text-left"
                onClick={() => {
                  setTitle(room.hasExplicitTitle ? room.title : '')
                  setEditing(true)
                }}
              >
                <span className="text-[16px] font-medium text-slate-900 dark:text-white">{room.title}</span>
                {!room.out && <span className="text-sm font-semibold text-brand-700 dark:text-brand-500">Rename</span>}
              </button>
            )}
          </Section>

          <Advanced>
          {provider && !room.out && <Section title="Offline delivery">
            <div className="space-y-3 py-3 text-sm text-slate-600 dark:text-slate-300">
              <p>{controller.offlineDelivery(roomId)
                ? 'Messages reach people even when you’re not online together. Encrypted copies wait on outside relays for up to 7 days.'
                : 'Off. Your messages arrive only when someone who has them is online at the same time as the recipient.'}</p>
              {!media.length && <p>Photos, videos and voice notes still need you online together.</p>}
              <p>{media.length ? 'Relays and media servers can’t read or view anything.' : 'Relays can’t read messages.'} They see IP addresses, sizes and timing, and may keep copies longer.</p>
              <p className="break-all text-xs">{destinations}</p>
              {status && <p role="status" className="font-medium">{status}</p>}
              {failed && <p role="alert">Couldn’t save this setting.</p>}
              <Button disabled={saving} variant={controller.offlineDelivery(roomId) ? 'secondary' : 'primary'} onClick={() => {
                setSaving(true)
                setFailed(false)
                void controller.toggleMailbox(roomId).catch(() => setFailed(true)).finally(() => setSaving(false))
              }}>{controller.offlineDelivery(roomId) ? 'Turn off for this chat' : 'Turn on for this chat'}</Button>
            </div>
          </Section>}
          {compatibility && !room.out && room.members.length > 1 && (
            <Section title="Device compatibility">
              <div className="space-y-2 py-3 text-sm text-slate-600 dark:text-slate-300">
                {compatibility.compatible ? <p>Everyone in this chat has confirmed support for device identities.</p> : <>
                  <p>This chat works on your primary device. Linked devices need compatible versions of Sotto from everyone.</p>
                  {compatibility.missing.map(m => (
                    <p key={m.pub} className="break-words">
                      {m.online
                        ? <>Ask <strong>{m.name}</strong> to update Sotto and reopen this chat to confirm support.</>
                        : <>Waiting for <strong>{m.name}</strong> to open this chat and confirm support.</>}
                    </p>
                  ))}
                  {compatibility.unknown > 0 && <p>Waiting for other devices to identify themselves.</p>}
                </>}
              </div>
            </Section>
          )}

          <Section title="Security">
            <div className="flex gap-3 py-3 text-sm text-slate-600 dark:text-slate-300">
              <ShieldIcon size={20} className="mt-0.5 shrink-0 text-brand-700 dark:text-brand-500" />
              <div className="space-y-2">
                <p>
                  Messages are end-to-end encrypted and signed by each sender. To be sure someone is who they say,
                  compare their safety code with them in person or on a call.
                </p>
                <p>
                  Everyone with the invite link can read this chat, including messages sent before they joined.
                  When an admin removes someone or locks the chat, it gets a new key: old links stop working, and
                  whoever was removed can’t read anything new. They keep what they already have.
                </p>
              </div>
            </div>
          </Section>

          </Advanced>

          <Button variant="secondary" className="w-full !text-red-600" onClick={() => setConfirmDelete(true)}>
            <TrashIcon size={18} /> Delete chat from this device
          </Button>
        </div>
      </main>

      <MemberSheet room={room} pub={member} onClose={() => setMember(undefined)} />
      <InviteSheet roomId={roomId} open={inviteOpen} onClose={() => setInviteOpen(false)} />
      <Sheet open={confirmDelete} onClose={() => setConfirmDelete(false)} title="Delete chat?">
        <p className="mb-5 text-[15px] text-slate-600 dark:text-slate-300">
          This removes the chat and its history from this device and stops relaying its messages. Other members
          keep their copies. This device keeps the chat ID, your public key and two counters so you can
          rejoin safely. {room.out ? '' : 'The current invite link lets you sync history again from other members.'}
        </p>
        {room.admin && !room.out && room.members.length > 2 && room.members.filter(m => m.admin).length === 1 && (
          <p className="mb-5 text-[15px] font-medium text-slate-800 dark:text-slate-100">
            You’re the only admin. Make someone else an admin first, or nobody will be able to remove people or unlock this chat.
          </p>
        )}
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={() => setConfirmDelete(false)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            className="flex-1"
            onClick={() => {
              void controller.deleteRoom(roomId).then(() => navigate({ name: 'home' }, { replace: true }))
            }}
          >
            Delete
          </Button>
        </div>
      </Sheet>
    </div>
  )
}
