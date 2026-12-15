import {
  createCipheriv,
  createDecipheriv,
  createSecretKey,
  type KeyObject,
  randomBytes,
} from 'node:crypto'

const IV = 12
const TAG = 16

/** Genau 32 Byte als Base64. Die Meldung nennt nie den Wert. */
export function parseMasterKey(value: string): KeyObject {
  const bytes = Buffer.from(value, 'base64')
  // Node überliest fremde Zeichen. Erst der Rückweg zeigt, ob wirklich Base64 dasteht.
  if (bytes.length !== 32 || bytes.toString('base64') !== value) {
    throw new Error('EVERLAST_MASTER_KEY ist ungültig: Erwartet werden 32 Byte als Base64.')
  }
  return createSecretKey(bytes)
}

/** Layout: IV, Tag, Chiffrat. `aad` bindet das Chiffrat an seine Zeile. */
export function seal(key: KeyObject, plain: string, aad: string): Uint8Array {
  const iv = randomBytes(IV)
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG })
  cipher.setAAD(Buffer.from(aad))
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body])
}

/** Wirft, wenn Schlüssel, Zeile oder Inhalt nicht passen. */
export function open(key: KeyObject, payload: Uint8Array, aad: string): string {
  const decipher = createDecipheriv('aes-256-gcm', key, payload.subarray(0, IV), {
    authTagLength: TAG,
  })
  decipher.setAuthTag(payload.subarray(IV, IV + TAG))
  decipher.setAAD(Buffer.from(aad))
  return Buffer.concat([decipher.update(payload.subarray(IV + TAG)), decipher.final()]).toString(
    'utf8',
  )
}
