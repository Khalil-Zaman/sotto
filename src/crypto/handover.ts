import { isHandover, type ActiveClaim, type Handover } from '../protocol/schema'
import { canonicalJson, fromB64u, fromUtf8, isB64u, toB64u, utf8 } from './encoding'
import { sign, verify, type Identity } from './identity'

const prefix = '#move='
export const handoverHash = (h: Handover) => prefix + toB64u(utf8(JSON.stringify(h)))
export function readHandover(hash: string): Handover | undefined {
  const raw = hash.slice(prefix.length)
  if (!hash.startsWith(prefix) || raw.length > 60_000 || !isB64u(raw)) return
  try {
    const h: unknown = JSON.parse(fromUtf8(fromB64u(raw)))
    return isHandover(h) ? h : undefined
  } catch { return undefined }
}

// One identity can only be active in one place, because two would reuse the
// same sequence numbers. The newest signed claim wins and the others pause.
const claimMessage = (room: string, { from, id, ts }: Omit<ActiveClaim, 'sig'>) =>
  utf8(`sotto/active/v1\n${room}\n` + canonicalJson({ from, id, ts }))
export function signClaim(identity: Identity, room: string, id: string, ts: number): ActiveClaim {
  const claim = { from: identity.publicKey, id, ts }
  return { ...claim, sig: sign(identity, claimMessage(room, claim)) }
}
export const verifyClaim = (room: string, claim: ActiveClaim) => verify(claim.from, claimMessage(room, claim), claim.sig)
