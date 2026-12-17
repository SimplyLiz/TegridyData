/**
 * Konten verwalten, auch während der Server läuft:
 *   pnpm konto anlegen <Name> [--admin] [--demo] [--kurz] [--kopie <Notebook> [--von <Konto>]]
 *   pnpm konto kopie <Name> <Notebook> [--von <Konto>] [--demo]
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
  pnpm konto anlegen <Name> [--admin] [--demo] [--kurz] [--kopie <Notebook> [--von <Konto>]]
  pnpm konto kopie <Name> <Notebook> [--von <Konto>] [--demo]
  pnpm konto passwort <Name> [--demo] [--kurz]
  pnpm konto liste [--demo]

  --admin  Zugang zum Admin-Bereich. Das erste Admin-Konto übernimmt Notebooks ohne Besitzer.
  --demo   Datenbank der Demo statt der eigenen Daten
  --kurz   erlaubt weniger als ${MIN_LENGTH} Zeichen, nur für lokale Server
  --kopie  Das Konto bekommt eine eigenständige Kopie dieses Notebooks (Name oder ID)
           statt eines leeren. \`kopie\` gibt einem bestehenden Konto eine weitere.
  --von    Konto, dem das Notebook gehört, falls der Name mehrfach vorkommt`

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
        kopie: { type: 'string' },
        von: { type: 'string' },
      },
    })
  } catch (error) {
    return fail(`${(error as Error).message}\n\n${USAGE}`)
  }
}

const { values, positionals } = parse()
const [command, name = '', notebookArg] = positionals
const ARGS: Record<string, number> = { liste: 1, anlegen: 2, passwort: 2, kopie: 3 }
if (!command || positionals.length !== ARGS[command]) fail(USAGE)
if (values.kopie !== undefined && command !== 'anlegen') fail(USAGE)
if (command !== 'liste' && !/^[\p{L}\p{N}][\p{L}\p{N}._-]{0,49}$/u.test(name)) {
  fail('Der Name darf Buchstaben, Ziffern, Punkt, Binde- und Unterstrich enthalten, höchstens 50.')
}

const ownDataDir = resolve(process.env.ANCS_DATA_DIR || 'data')
const dataDir = values.demo ? demoDataDir(ownDataDir) : ownDataDir
mkdirSync(dataDir, { recursive: true, mode: 0o700 })
const store = new Store(join(dataDir, 'ancs.db'))

function ownerName(notebookId: string): string {
  const owner = store.ownerOf(notebookId)
  return store.users().find((u) => u.id === owner)?.name ?? 'ohne Konto'
}

/** Name oder ID; bei gleichen Namen entscheidet `--von`. */
function findNotebook(wanted: string): string {
  let found = store.notebooks().filter((n) => n.id === wanted || n.name === wanted)
  if (values.von !== undefined) {
    const owner = store.userByName(values.von) ?? fail(`Das Konto „${values.von}“ gibt es nicht.`)
    found = found.filter((n) => store.ownerOf(n.id) === owner.id)
  }
  const [only, ...rest] = found
  if (!only) fail(`Kein Notebook „${wanted}“${values.von ? ` von „${values.von}“` : ''}.`)
  if (rest.length > 0) {
    const all = found.map((n) => `${n.id} (${ownerName(n.id)})`).join(', ')
    fail(`„${wanted}“ gibt es mehrfach: ${all}. Mit --von <Konto> oder der ID wählen.`)
  }
  return only.id
}

try {
  if (command === 'liste') {
    for (const user of store.users()) {
      const notebooks = store.notebooksOf(user.id).map((n) => `„${n.name}“`)
      console.log(`${user.name}${user.admin ? ' (Admin)' : ''}: ${notebooks.join(', ')}`)
    }
    const ownerless = store.notebooks().filter((n) => store.ownerOf(n.id) === null)
    if (ownerless.length > 0) {
      console.log(`ohne Konto: ${ownerless.map((n) => `„${n.name}“`).join(', ')}`)
    }
  } else if (command === 'anlegen') {
    if (store.userByName(name)) fail(`Das Konto „${name}“ gibt es schon.`)
    const copyOf = values.kopie === undefined ? undefined : findNotebook(values.kopie)
    const passwordHash = await newHash(values.kurz)
    const user = store.createUser({ name, passwordHash, admin: values.admin, copyOf })
    if (!user) fail(`Das Konto „${name}“ gibt es schon.`)
    const notebooks = store.notebooksOf(user.id).map((n) => `„${n.name}“`)
    console.log(`Konto „${name}“ in ${dataDir} angelegt. Notebooks: ${notebooks.join(', ')}`)
  } else if (command === 'kopie') {
    const user = store.userByName(name) ?? fail(`Das Konto „${name}“ gibt es nicht.`)
    const copy = store.copyNotebook(findNotebook(notebookArg as string), user.id)
    if (!copy) fail('Das Notebook gibt es nicht mehr.')
    console.log(`„${copy.name}“ für „${user.name}“ kopiert (${copy.id}).`)
  } else {
    const user = store.userByName(name) ?? fail(`Das Konto „${name}“ gibt es nicht.`)
    store.setPassword(user.id, await newHash(values.kurz))
    console.log(`Neues Passwort für „${user.name}“ gesetzt, alle Sitzungen sind beendet.`)
  }
} finally {
  store.close()
}
