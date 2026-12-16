import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it, onTestFinished } from 'vitest'
import { setup } from '../server/test-setup.ts'
import { hashBytes, originalFiles } from './files.ts'
import { MIGRATIONS } from './schema.ts'
import { Store, type User } from './store.ts'

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ancs-store-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

it('migriert einmal, ein Konto beginnt mit genau einem Notebook', () => {
  const path = join(tempDir(), 'db')
  const first = new Store(path)
  expect(first.notebooks()).toEqual([])
  const lisa = first.createUser({ name: 'lisa', passwordHash: 'x', admin: false }) as User
  const [notebook, ...rest] = first.notebooksOf(lisa.id)
  expect(notebook?.name).toBe('Mein Notebook')
  expect(rest).toEqual([])
  first.close()
  const second = new Store(path)
  expect(second.notebooks()).toEqual([notebook])
  second.close()
  const raw = new DatabaseSync(path)
  expect(raw.prepare('PRAGMA user_version').get()).toEqual({ user_version: MIGRATIONS.length })
  expect(raw.prepare('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'wal' })
  raw.exec('PRAGMA user_version = 999')
  raw.close()
  expect(() => new Store(path)).toThrow(/neuer/)
})

it('trägt den Dateityp bei vorhandenen Zitaten nach', () => {
  const path = join(tempDir(), 'db')
  const raw = new DatabaseSync(path)
  const before = MIGRATIONS.findIndex((sql) => sql.includes('ALTER TABLE citation ADD COLUMN kind'))
  for (const sql of MIGRATIONS.slice(0, before)) raw.exec(sql)
  raw.exec(`PRAGMA user_version = ${before};
    PRAGMA foreign_keys = OFF;
    INSERT INTO source_version (id, source_id, hash, file_name, kind, created_at)
      VALUES ('v', 's', 'h', 'a.md', 'md', '');
    INSERT INTO document_text (id, version_id, parser, text, boxes, pages, pages_without_text)
      VALUES ('d', 'v', '', '', '[]', '[]', '[]');
    INSERT INTO citation (id, message_id, segment, position, document_text_id, title, start, "end", quoted, page)
      VALUES ('1', 'm', 0, 0, 'd', '', 0, 1, '', NULL),
             ('2', 'm', 0, 1, NULL, '', 0, 1, '', 3),
             ('3', 'm', 0, 2, NULL, '', 0, 1, '', NULL)`)
  raw.exec(MIGRATIONS[before] ?? '')
  expect(
    raw
      .prepare('SELECT kind FROM citation ORDER BY id')
      .all()
      .map((row) => row.kind),
  ).toEqual(['md', 'pdf', null])
  raw.close()
})

it('Regel 1: Dokumenttext lässt sich nicht ändern', async () => {
  const dir = tempDir()
  const t = setup({ dir, dbPath: join(dir, 'db') })
  await t.importText('a.txt', 'Der Originaltext.')
  const raw = new DatabaseSync(join(dir, 'db'))
  expect(() => raw.exec(`UPDATE document_text SET text = 'anders'`)).toThrow(/unveränderlich/)
  expect(() => raw.exec(`UPDATE document_text SET boxes = '[1]'`)).toThrow(/unveränderlich/)
  raw.close()
})

it('erhöht die Revision nur bei tatsächlicher Änderung der Auswahl', async () => {
  const t = setup()
  const id = await t.importText('a.txt', 'Text')
  const before = t.notebook().revision
  const version = t.store.version(id)
  if (!version) throw new Error()
  t.store.setSelected(version, true)
  expect(t.notebook().revision).toBe(before)
  t.store.setSelected(version, false)
  expect(t.notebook().revision).toBe(before + 1)
})

it('gibt beim Löschen nur Hashes frei, die keine andere Fassung nutzt', () => {
  const dir = tempDir()
  const t = setup({ dir, dbPath: join(dir, 'db') })
  t.register('a.txt', 'gemeinsam')
  // Phase 1 hat nur ein Notebook; das zweite entsteht hier von Hand.
  const raw = new DatabaseSync(join(dir, 'db'))
  raw.exec(`INSERT INTO notebook (id, name) VALUES ('zwei', 'Zwei')`)
  raw.close()
  const hash = hashBytes(new TextEncoder().encode('gemeinsam'))
  const input = { sourceId: null, title: 'b', fileName: 'b.txt', kind: 'txt', hash } as const
  expect(t.store.registerVersion({ ...input, notebookId: 'zwei' }).ok).toBe(true)

  const first = t.notebook().sources[0]?.id as string
  const second = t.store.notebook('zwei')?.sources[0]?.id as string
  expect(t.store.deleteSource(first)?.unusedHashes).toEqual([])
  expect(t.store.deleteSource(second)?.unusedHashes).toEqual([hash])
  expect(t.store.deleteSource(second)).toBeNull()
})

it('Dateien: Name nur aus dem Hash, Reste verschwinden beim Aufräumen', async () => {
  const dir = join(tempDir(), 'originals')
  const files = originalFiles(dir)
  const bytes = new TextEncoder().encode('Inhalt')
  const hash = hashBytes(bytes)
  files.write(hash, bytes)
  files.write(hash, bytes)
  expect(readdirSync(dir)).toEqual([hash])
  expect(new Uint8Array(await files.read(hash))).toEqual(bytes)
  expect(() => files.write('../../etc/passwd', bytes)).toThrow(/Hash/)

  writeFileSync(join(dir, `${hash}.1234-ab.tmp`), 'halb')
  writeFileSync(join(dir, 'fremd.txt'), 'nicht unsere Datei')
  const orphan = 'a'.repeat(64)
  files.write(orphan, bytes)
  files.removeExcept(new Set([hash]))
  expect(readdirSync(dir).sort()).toEqual([hash, 'fremd.txt'].sort())
  files.remove(hash)
  expect(existsSync(join(dir, hash))).toBe(false)
})
