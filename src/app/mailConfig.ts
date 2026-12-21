import { providerOrigin, relayOrigins } from '../network/providers'

export const relays = relayOrigins(import.meta.env.VITE_MAILBOX_RELAY)
export const media = providerOrigin(import.meta.env.VITE_BLOSSOM_ORIGIN, 'https:')
/** Consent is stored against this exact set, so changing a provider asks again. */
export const provider = relays.length ? JSON.stringify([relays.join(','), media]) : undefined
export const destinations = [...relays, media].filter(Boolean).join(' · ')
