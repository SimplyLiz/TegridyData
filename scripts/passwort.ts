/** Liest ein Passwort ohne Echo und gibt nur dessen Hash für EVERLAST_PASSWORD_HASH aus. */
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { text } from 'node:stream/consumers'
import { hashPassword } from '../src/server/password.ts'

const MIN_LENGTH = 12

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
  process.stderr.write(`Passwort (mindestens ${MIN_LENGTH} Zeichen): `)
  const first = await input.question('')
  process.stderr.write('\nNoch einmal: ')
  const second = await input.question('')
  process.stderr.write('\n')
  input.close()
  if (first !== second) fail('Die Eingaben stimmen nicht überein.')
  return first
}

const password = await ask()
if (password.length < MIN_LENGTH) fail(`Das Passwort braucht mindestens ${MIN_LENGTH} Zeichen.`)
console.log(await hashPassword(password))
