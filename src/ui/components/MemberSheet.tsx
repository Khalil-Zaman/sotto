import { useEffect, useState } from 'react'
import type { RoomView } from '../../messaging/view'
import { useController } from '../context'
import { Button, Sheet } from './common'

/** Why changing who is in a chat failed. */
export const why = (e: unknown) => {
  const { message } = e as Error
  return message === 'offline' ? 'You need to be online to do that.' :
    message === 'alone' ? 'Someone else in the chat needs to be online too, because offline delivery is off here.' :
    'That didn’t work. Please try again.'
}

/** What you can do about one person in a chat. */
export function MemberSheet({ room, pub, onClose }: { room: RoomView; pub: string | undefined; onClose: () => void }) {
  const controller = useController()
  const [removing, setRemoving] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState('')
  useEffect(() => {
    setRemoving(false)
    setFailed('')
  }, [pub])
  const m = room.members.find(x => x.pub === pub)
  const engine = controller.engine(room.id)
  if (!m || !engine) return null

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    setFailed('')
    try {
      await work()
      onClose()
    } catch (e) {
      setFailed(why(e))
    } finally {
      setBusy(false)
    }
  }
  const manage = room.admin && m.pub !== room.creator
  return (
    <Sheet open onClose={onClose} title={removing ? `Remove ${m.name}?` : m.name}>
      {removing ? <>
        <p className="mb-3 text-[15px] text-slate-600 dark:text-slate-300">
          {m.name} won’t get anything new from this chat, and old invite links stop working. They keep the messages they already have.
        </p>
        <p className="mb-5 text-sm text-slate-500 dark:text-slate-400">
          {controller.offlineDelivery(room.id)
            ? 'Anyone still on an older version of Sotto needs to update before they see new messages.'
            : 'Offline delivery is off here, so anyone who isn’t online right now will need a new invite link.'}
        </p>
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={() => setRemoving(false)}>Cancel</Button>
          <Button variant="danger" className="flex-1" disabled={busy} onClick={() => void run(() => controller.manage(room.id, e => e.removeMember(m.pub)))}>Remove</Button>
        </div>
      </> : (
        <div className="flex flex-col gap-2">
          {manage && <Button variant="secondary" disabled={busy} onClick={() => void run(() => controller.manage(room.id, e => e.setAdmin(m.pub, !m.admin)))}>
            {m.admin ? 'Remove as admin' : 'Make admin'}
          </Button>}
          {!m.online && <>
            <Button variant="secondary" disabled={busy} onClick={() => void run(() => engine.setInactive(m.pub, !m.inactive))}>
              {m.inactive ? 'Include again' : 'Mark inactive'}
            </Button>
            {!m.inactive && <p className="px-1 text-xs text-slate-500 dark:text-slate-400">Delivered and Read stop waiting for them. Only changes this device.</p>}
          </>}
          {manage && <Button variant="secondary" className="!text-red-600 dark:!text-red-400" onClick={() => setRemoving(true)}>Remove from chat</Button>}
          {!manage && m.online && <p className="text-[15px] text-slate-600 dark:text-slate-300">
            {m.admin ? `${m.name} is an admin here.` : 'Only admins can remove people or make someone an admin.'}
          </p>}
        </div>
      )}
      {failed && <p role="alert" className="mt-3 text-sm text-red-600">{failed}</p>}
    </Sheet>
  )
}
