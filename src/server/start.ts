/** Womit der Server startet: mit eigenen Daten oder mit der mitgelieferten Demo. */
import { cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'

/** Mitgelieferte Demo, wird nie verändert. Erzeugt von scripts/demo-datenbank.ts. */
export const DEMO_DIR = resolve(import.meta.dirname, '../../demo/datenbank')

export type Start = 'eigene' | 'demo'

/** `--demo` oder `--eigene`, sonst `ANCS_START`. Null heißt: nicht festgelegt. */
export function startFrom(args: string[], setting: string | undefined): Start | null {
  const { values } = parseArgs({
    args,
    options: { demo: { type: 'boolean' }, eigene: { type: 'boolean' } },
  })
  if (values.demo && values.eigene) throw new Error('Entweder --demo oder --eigene, nicht beides')
  if (values.demo) return 'demo'
  if (values.eigene) return 'eigene'
  if (!setting) return null
  if (setting !== 'demo' && setting !== 'eigene') {
    throw new Error('ANCS_START ist ungültig. Möglich: eigene, demo')
  }
  return setting
}

/** Versteht die Eingabe im Terminal. Leer heißt eigene Daten, null heißt: noch einmal fragen. */
export function parseChoice(input: string): Start | null {
  const choice = input.trim()
  if (choice === '' || choice === '1') return 'eigene'
  return choice === '2' ? 'demo' : null
}

export async function askStart(dataDir: string): Promise<Start> {
  const own = existsSync(join(dataDir, 'ancs.db'))
    ? 'Mit den eigenen Daten weiterarbeiten'
    : 'Frisch starten, mit leerer Datenbank'
  const input = createInterface({ input: process.stdin, output: process.stdout })
  input.on('SIGINT', () => process.exit(130))
  // Strg+D beendet die Eingabe, ohne dass `question` je antwortet.
  const ended = () => process.exit(130)
  input.on('close', ended)
  console.log(
    `Womit starten?\n  1  ${own}\n  2  Demo: Notebook „Novara“ mit Dokumenten, Konflikten und Chat`,
  )
  let start: Start | null = null
  while (!start) start = parseChoice(await input.question('Auswahl [1]: '))
  input.off('close', ended)
  input.close()
  return start
}

/**
 * Ordner der Demo neben den eigenen Daten. Beim ersten Mal entsteht er als Kopie, danach geht es mit
 * ihm weiter. Wer ihn löscht, bekommt beim nächsten Start wieder den Ausgangszustand.
 */
export function demoDataDir(dataDir: string, from = DEMO_DIR): string {
  const target = join(dataDir, 'demo')
  if (existsSync(target)) return target
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  // Erst vollständig kopieren, dann umbenennen: Ein Abbruch hinterlässt keine halbe Demo.
  const temp = mkdtempSync(join(dataDir, 'demo-'))
  try {
    cpSync(from, temp, { recursive: true })
    renameSync(temp, target)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
  return target
}
