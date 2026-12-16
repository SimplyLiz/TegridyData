/**
 * Konten verwalten, auch während der Server läuft:
 *   pnpm konto anlegen <Name> [--admin] [--demo] [--kurz]
 *   pnpm konto passwort <Name> [--demo] [--kurz]
 *   pnpm konto liste [--demo]
 * Das Passwort kommt ohne Echo aus dem Terminal oder aus der Standardeingabe.
 */
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { text } from 'node:stream/consumers'
import { parseArgs } from 'node:util'
import { hashPassword } from '../src/server/password.ts'
import { demoDataDir } from '../src/server/start.ts'
import { Store } from '../src/store/store.ts'

const MIN_LENGTH = 12
const USAGE = `Aufruf:
  pnpm konto anlegen <Name> [--admin] [--demo] [--kurz]
  pnpm konto passwort <Name> [--demo] [--kurz]
  pnpm konto liste [--demo]

  --admin  Zugang zum Admin-Bereich. Das erste Admin-Konto übernimmt Notebooks ohne Besitzer.
  --demo   Datenbank der Demo statt der eigenen Daten
  --kurz   erlaubt weniger als ${MIN_LENGTH} Zeichen, nur für lokale Server`

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

async function ask(): Promise<string> {
  if (!process.stdin.isTTY) return (await text(process.stdin)).replace(/\r?\n$/, '')
  // readline schreibt das Echo in `output`, also ins Leere.
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() })
  const input = createInterface({ input: process.stdin, output: silent, terminal: true })
  input.on('SIGINT', () => process.exit(130))
  process.stderr.write('Passwort: ')
  const first = await input.question('')
  process.stderr.write('\nNoch einmal: ')
  const second = await input.question('')
  process.stderr.write('\n')
  input.close()
  if (first !== second) fail('Die Eingaben stimmen nicht überein.')
  return first
}

async function newHash(short: boolean): Promise<string> {
  const password = await ask()
  if (!password) fail('Das Passwort ist leer.')
  if (!short && password.length < MIN_LENGTH) {
    fail(`Das Passwort braucht mindestens ${MIN_LENGTH} Zeichen. Nur lokal: --kurz`)
  }
  return hashPassword(password)
}

function parse() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        admin: { type: 'boolean', default: false },
        demo: { type: 'boolean', default: false },
        kurz: { type: 'boolean', default: false },
      },
    })
  } catch (error) {
    return fail(`${(error as Error).message}\n\n${USAGE}`)
  }
}

const { values, positionals } = parse()
const [command, name = ''] = positionals
const known = command === 'liste' || command === 'anlegen' || command === 'passwort'
if (!known || positionals.length !== (command === 'liste' ? 1 : 2)) fail(USAGE)
if (command !== 'liste' && !/^[\p{L}\p{N}][\p{L}\p{N}._-]{0,49}$/u.test(name)) {
  fail('Der Name darf Buchstaben, Ziffern, Punkt, Binde- und Unterstrich enthalten, höchstens 50.')
}

const ownDataDir = resolve(process.env.ANCS_DATA_DIR || 'data')
const dataDir = values.demo ? demoDataDir(ownDataDir) : ownDataDir
mkdirSync(dataDir, { recursive: true, mode: 0o700 })
const store = new Store(join(dataDir, 'ancs.db'))
try {
  if (command === 'liste') {
    for (const user of store.users()) {
      const notebooks = store.notebooksOf(user.id).map((n) => `„${n.name}“`)
      console.log(`${user.name}${user.admin ? ' (Admin)' : ''}: ${notebooks.join(', ')}`)
    }
  } else if (command === 'anlegen') {
    if (store.userByName(name)) fail(`Das Konto „${name}“ gibt es schon.`)
    const passwordHash = await newHash(values.kurz)
    const user = store.createUser({ name, passwordHash, admin: values.admin })
    if (!user) fail(`Das Konto „${name}“ gibt es schon.`)
    const notebooks = store.notebooksOf(user.id).map((n) => `„${n.name}“`)
    console.log(`Konto „${name}“ in ${dataDir} angelegt. Notebooks: ${notebooks.join(', ')}`)
  } else {
    const user = store.userByName(name) ?? fail(`Das Konto „${name}“ gibt es nicht.`)
    store.setPassword(user.id, await newHash(values.kurz))
    console.log(`Neues Passwort für „${user.name}“ gesetzt, alle Sitzungen sind beendet.`)
  }
} finally {
  store.close()
}
