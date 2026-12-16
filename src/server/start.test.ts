import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { hashBytes } from '../store/files.ts'
import { Store } from '../store/store.ts'
import { DEMO_DIR, demoDataDir, parseChoice, startFrom } from './start.ts'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ancs-start-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

it('nimmt Schalter vor ANCS_START und weist Unklares ab', () => {
  expect(startFrom([], undefined)).toBeNull()
  expect(startFrom([], 'demo')).toBe('demo')
  expect(startFrom(['--eigene'], 'demo')).toBe('eigene')
  expect(startFrom(['--demo'], undefined)).toBe('demo')
  expect(() => startFrom(['--demo', '--eigene'], undefined)).toThrow('nicht beides')
  expect(() => startFrom([], 'frisch')).toThrow('ANCS_START')
  expect(() => startFrom(['--dmeo'], undefined)).toThrow()
})

it('versteht die Auswahl im Terminal', () => {
  expect(['', ' 1 ', '2', '3', 'ja'].map(parseChoice)).toEqual([
    'eigene',
    'eigene',
    'demo',
    null,
    null,
  ])
})

it('kopiert die Demo einmal und lässt eigene Daten und spätere Änderungen in Ruhe', async () => {
  writeFileSync(join(dir, 'ancs.db'), 'eigene')
  const demo = demoDataDir(dir)
  expect(readdirSync(dir).sort()).toEqual(['ancs.db', 'demo'])
  writeFileSync(join(demo, 'ancs.db'), 'verändert')
  expect(demoDataDir(dir)).toBe(demo)
  expect(await readFile(join(demo, 'ancs.db'), 'utf8')).toBe('verändert')
  expect(await readFile(join(dir, 'ancs.db'), 'utf8')).toBe('eigene')
})

it('liefert eine vollständige Demo ohne Sitzungen und Schlüssel aus', async () => {
  const demo = demoDataDir(dir)
  const store = new Store(join(demo, 'ancs.db'))
  const hashes = store.usedHashes()
  expect(store.notebooks().map(({ name }) => name)).toEqual(['Novara'])
  store.close()
  expect(readdirSync(join(demo, 'originals')).sort()).toEqual([...hashes].sort())
  for (const hash of hashes) {
    expect(hashBytes(await readFile(join(demo, 'originals', hash)))).toBe(hash)
  }
  const db = new DatabaseSync(join(DEMO_DIR, 'ancs.db'), { readOnly: true })
  const count = (table: string) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n
  expect(['session', 'admin_session', 'api_key', 'usage_event'].map(count)).toEqual([0, 0, 0, 0])
  expect(count('message')).toBe(16)
  db.close()
})
