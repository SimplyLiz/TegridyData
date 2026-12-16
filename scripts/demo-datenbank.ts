/**
 * Erzeugt demo/datenbank aus dem Datenordner eines Novara-Laufs (docs/user/novara.md):
 * `pnpm demo:datenbank <Datenordner>`. Der Ordner bleibt unverändert. Konten, Sitzungen, Schlüssel,
 * Verbrauch, zurückgenommene Testentscheidungen und andere Notebooks kommen nicht mit.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { DEMO_DIR } from '../src/server/start.ts'
import { hashBytes } from '../src/store/files.ts'
import { Store } from '../src/store/store.ts'

const NOTEBOOK = 'Novara'

const from = process.argv[2]
// Vor der Umbenennung des Projekts hieß die Datei everlast.db.
const origin = from && ['ancs.db', 'everlast.db'].map((n) => join(from, n)).find(existsSync)
if (!from || !origin) {
  console.error('Aufruf: pnpm demo:datenbank <Datenordner mit ancs.db und originals>')
  process.exit(1)
}

const work = mkdtempSync(join(tmpdir(), 'ancs-demo-'))
try {
  const copy = join(work, 'ancs.db')
  // VACUUM INTO liest auch, was noch im WAL steht.
  const source = new DatabaseSync(origin, { readOnly: true })
  source.prepare('VACUUM INTO ?').run(copy)
  source.close()

  // Hebt das Schema auf den heutigen Stand.
  const store = new Store(copy)
  const notebooks = store.notebooks()
  if (!notebooks.some(({ name }) => name === NOTEBOOK)) {
    throw new Error(`Kein Notebook „${NOTEBOOK}“ in ${origin}`)
  }
  for (const { id, name } of notebooks) if (name !== NOTEBOOK) store.deleteNotebook(id)
  const hashes = store.usedHashes()
  store.close()

  const db = new DatabaseSync(copy)
  db.exec(`PRAGMA foreign_keys = ON;
    UPDATE notebook SET owner_id = NULL; DELETE FROM user;
    DELETE FROM api_key; DELETE FROM usage_event;
    DELETE FROM decision_known
      WHERE decision_id IN (SELECT id FROM decision WHERE revoked_at IS NOT NULL);
    DELETE FROM decision WHERE revoked_at IS NOT NULL;`)
  const broken = db.prepare('PRAGMA foreign_key_check').all()
  if (broken.length > 0) throw new Error(`Verwaiste Verweise: ${JSON.stringify(broken)}`)

  rmSync(DEMO_DIR, { recursive: true, force: true })
  mkdirSync(join(DEMO_DIR, 'originals'), { recursive: true })
  db.prepare('VACUUM INTO ?').run(join(DEMO_DIR, 'ancs.db'))
  db.close()
  for (const hash of hashes) {
    const original = join(from, 'originals', hash)
    if (hashBytes(readFileSync(original)) !== hash) throw new Error(`Original beschädigt: ${hash}`)
    copyFileSync(original, join(DEMO_DIR, 'originals', hash))
  }
  console.log(`${DEMO_DIR}: Notebook „${NOTEBOOK}“, ${hashes.size} Originale`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
