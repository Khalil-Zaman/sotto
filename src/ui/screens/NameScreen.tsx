import { useState } from 'react'
import { setNamed } from '../../app/names'
import { LIMITS } from '../../protocol/schema'
import { useController, useSnapshot } from '../context'
import { Avatar, Button } from '../components/common'

/** Asked once, before anyone else sees this person. */
export function NameScreen() {
  const controller = useController()
  const profile = useSnapshot().self!.profile
  const [name, setName] = useState('')
  const [state, setState] = useState<'saving' | 'failed'>()
  const save = async () => {
    setState('saving')
    try {
      setNamed(true)
      await controller.updateProfile({ ...profile, name: name.trim() })
    } catch {
      setNamed(false)
      setState('failed')
    }
  }
  return (
    <main className="h-app pl-safe pr-safe flex flex-col items-center overflow-y-auto bg-slate-50 dark:bg-ink-900">
      <form className="w-full max-w-sm px-6 pt-20 pb-8 text-center" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <div className="mb-5 flex justify-center"><Avatar emoji={profile.emoji} color={profile.color} size={84} /></div>
        <label htmlFor="your-name" className="block text-2xl font-bold text-slate-900 dark:text-white">What’s your name?</label>
        <p className="mt-2 mb-6 text-slate-600 dark:text-slate-400">So people in your chats know it’s you.</p>
        <input id="your-name" autoFocus autoComplete="given-name" autoCapitalize="words" enterKeyHint="done" value={name}
          maxLength={LIMITS.displayNameChars} onChange={(e) => setName(e.target.value)}
          className="mb-4 w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-center text-lg text-slate-900 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 dark:border-white/20 dark:bg-ink-800 dark:text-white" />
        <Button type="submit" className="w-full" disabled={!name.trim() || state === 'saving'}>Continue</Button>
        {state === 'failed' && <p role="alert" className="mt-3 text-sm text-red-600">Couldn’t save your name. Try again.</p>}
      </form>
    </main>
  )
}
