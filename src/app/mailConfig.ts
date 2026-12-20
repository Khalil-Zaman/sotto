import { providerOrigin } from '../network/providers'

export const relay = providerOrigin(import.meta.env.VITE_MAILBOX_RELAY, 'wss:')
export const media = providerOrigin(import.meta.env.VITE_BLOSSOM_ORIGIN, 'https:')
export const provider = relay ? JSON.stringify([relay, media]) : undefined
export const destinations = [relay, media].filter(Boolean).join(' · ')
