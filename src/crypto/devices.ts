import { canonicalJson, utf8 } from './encoding'
import { isPublicKey, sign, verify, type Identity } from './identity'
import {
  isDeviceCertificate, isDeviceHello, isRoomId, PROTOCOL_VERSION, type DeviceCertificate, type DeviceHello,
} from '../protocol/schema'

/** Public identity data only. No private person key is needed on a linked device. */
export type DeviceIdentity = {
  readonly person: string
  readonly device: string
  readonly role: 'primary' | 'linked'
}

// Older profiles have only a signing key. Preserve that key as their person ID.
type Credentials = { identity: Identity; personKey?: string }

export function localDevice({ identity, personKey }: Credentials): DeviceIdentity {
  const device = identity.publicKey
  const person = personKey ?? device
  if (!isPublicKey(person)) throw Error('Invalid person key')
  return { person, device, role: person === device ? 'primary' : 'linked' }
}

export function ownerKey(self: Credentials): Identity {
  if (localDevice(self).role !== 'primary') throw Error('Only your primary device can manage your identity.')
  return self.identity
}

const delegation = (room: string, person: string, device: string) =>
  utf8('sotto/v3/device-certificate\n' + canonicalJson({ room, person, device }))

export function certifyDevice(self: Credentials, device: string, room: string): DeviceCertificate {
  const owner = ownerKey(self)
  const person = owner.publicKey
  const sig = sign(owner, delegation(room, person, device))
  const certificate = { v: PROTOCOL_VERSION, person, device, room, sig }
  if (!isDeviceCertificate(certificate)) throw Error('Invalid device certificate')
  return certificate
}

// The caller must already have authenticated the device's own signature.
// A certificate is never permission to delegate again or to rewrite old events.
export function linkedDevice(room: string, signer: string, certificate: unknown): DeviceIdentity | undefined {
  if (!isDeviceCertificate(certificate) || certificate.room !== room || certificate.device !== signer) return
  const { person, device, sig } = certificate
  if (!verify(person, delegation(room, person, device), sig)) return
  return { person, device, role: 'linked' }
}

const capability = (room: string, peer: string, ts: number) =>
  utf8('sotto/v3/device-hello\n' + canonicalJson({ room, peer, ts }))

export function deviceHello(key: Identity, room: string, peer: string, ts: number): DeviceHello {
  return { t: 'device', v: PROTOCOL_VERSION, from: key.publicKey, ts, sig: sign(key, capability(room, peer, ts)) }
}

export function verifyDeviceHello(room: string, peer: string, hello: DeviceHello) {
  return isRoomId(room) && peer.length > 0 && peer.length <= 256 && isDeviceHello(hello) &&
    verify(hello.from, capability(room, peer, hello.ts), hello.sig)
}
