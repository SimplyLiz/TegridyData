import { randomBytes } from 'node:crypto'
import { expect, it } from 'vitest'
import { open, parseMasterKey, seal } from './crypto.ts'

const newKey = () => parseMasterKey(randomBytes(32).toString('base64'))

it('öffnet nur mit demselben Hauptschlüssel und derselben Zeile', () => {
  const key = newKey()
  const payload = seal(key, 'geheim ü', 'api_key:1:openai')
  expect(open(key, payload, 'api_key:1:openai')).toBe('geheim ü')
  expect(() => open(newKey(), payload, 'api_key:1:openai')).toThrow()
  expect(() => open(key, payload, 'api_key:2:openai')).toThrow()
  expect(() => open(key, payload, 'api_key:1:anthropic')).toThrow()
})

it('verschlüsselt gleichen Text jedes Mal anders', () => {
  const key = newKey()
  expect(seal(key, 'geheim', 'a')).not.toEqual(seal(key, 'geheim', 'a'))
})

it('bemerkt jedes veränderte Byte und jede Kürzung', () => {
  const key = newKey()
  const payload = seal(key, 'geheim', 'a')
  for (let i = 0; i < payload.length; i++) {
    const changed = Uint8Array.from(payload)
    changed[i] = (changed[i] as number) ^ 1
    expect(() => open(key, changed, 'a')).toThrow()
    expect(() => open(key, payload.subarray(0, i), 'a')).toThrow()
  }
})

it('nimmt als Hauptschlüssel nur Base64 von genau 32 Byte und nennt ihn nie', () => {
  const good = randomBytes(32).toString('base64')
  const bad = [
    '',
    randomBytes(31).toString('base64'),
    randomBytes(33).toString('base64'),
    randomBytes(32).toString('hex'),
    good.slice(0, -1),
    `${good}\n`,
    `!${good}`,
  ]
  for (const value of bad) {
    let message = ''
    try {
      parseMasterKey(value)
    } catch (error) {
      message = String(error)
    }
    expect(message).toMatch(/EVERLAST_MASTER_KEY ist ungültig/)
    if (value) expect(message).not.toContain(value.trim())
  }
})
