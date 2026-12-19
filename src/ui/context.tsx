import { createContext, useContext, useSyncExternalStore } from 'react'
import type { AppController, Snapshot } from '../app/controller'

export const ControllerContext = createContext<AppController | null>(null)

export function useController(): AppController {
  const c = useContext(ControllerContext)
  if (!c) throw new Error('AppController missing')
  return c
}

export function useSnapshot(): Snapshot {
  const c = useController()
  return useSyncExternalStore(c.subscribe, c.getSnapshot)
}
