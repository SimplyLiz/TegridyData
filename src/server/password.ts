import { randomBytes, type ScryptOptions, scrypt, timingSafeEqual } from 'node:crypto'

/** 32 MiB je Prüfung, nach OWASP gleichwertig zu N = 2^17, p = 1. */
const COST = { N: 2 ** 15, r: 8, p: 3 }
const KEY_LENGTH = 32

function derive(password: string, salt: Buffer, cost: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // NFC: Dasselbe Passwort soll auf jeder Tastatur dieselben Bytes ergeben.
    scrypt(
      password.normalize('NFC'),
      salt,
      KEY_LENGTH,
      { ...cost, maxmem: 256 * 1024 * 1024 },
      (error, key) => (error ? reject(error) : resolve(key)),
    )
  })
}

/** `scrypt:N:r:p:salt:hash`. Ohne `$`, damit Shell und Docker Compose nichts ersetzen. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await derive(password, salt, COST)
  const parts = [COST.N, COST.r, COST.p, salt.toString('base64url'), key.toString('base64url')]
  return `scrypt:${parts.join(':')}`
}

/** Gleicher Aufwand, nie ein Treffer: Die Dauer verrät so nicht, ob es einen Namen gibt. */
export const NO_PASSWORD = `scrypt:${COST.N}:${COST.r}:${COST.p}:${'A'.repeat(22)}:${'A'.repeat(43)}`

export type PasswordCheck = (password: string) => Promise<boolean>

/** Wirft bei ungültigem Format. */
export function passwordCheck(hash: string): PasswordCheck {
  const match = /^scrypt:(\d+):(\d+):(\d+):([\w-]+):([\w-]+)$/.exec(hash)
  const salt = Buffer.from(match?.[4] ?? '', 'base64url')
  const expected = Buffer.from(match?.[5] ?? '', 'base64url')
  if (!match || salt.length < 16 || expected.length !== KEY_LENGTH) {
    throw new Error(
      'Passwort-Hash hat ein unbekanntes Format. Neu setzen mit: pnpm konto passwort <Name>',
    )
  }
  const cost = { N: Number(match[1]), r: Number(match[2]), p: Number(match[3]) }
  return async (password) => timingSafeEqual(await derive(password, salt, cost), expected)
}
