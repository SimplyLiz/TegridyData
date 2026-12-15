import { splitPassages } from '../../src/passages/split.ts'
import { duplicates, quoteErrors, textErrors } from '../validate.ts'
import type { DiffSet } from './load.ts'
import { type DiffPair, PAIR_KINDS, type PairKind } from './schema.ts'

const PAIR_TARGETS: Record<PairKind, number> = {
  layout: 1,
  tippfehler: 1,
  ueberschrift: 1,
  inhalt: 3,
}

export function validateDiffSet(set: DiffSet): string[] {
  const errors = [...set.errors]

  const declared = set.pairs.flatMap((pair) => [pair.documents.old, pair.documents.new])
  for (const path of duplicates(declared)) errors.push(`${path}: mehrfach angemeldet`)
  for (const [path, content] of set.documents) {
    if (!declared.includes(path)) errors.push(`${path}: in keinem Paar angemeldet`)
    errors.push(...textErrors(content).map((message) => `${path}: ${message}`))
  }

  for (const pair of set.pairs) {
    const oldText = set.documents.get(pair.documents.old)
    const newText = set.documents.get(pair.documents.new)
    for (const path of Object.values(pair.documents)) {
      if (!path.startsWith(`${pair.id}/`)) errors.push(`${path}: fremder Ordner`)
    }
    if (oldText === undefined || newText === undefined) {
      errors.push(`${pair.id}: Datei fehlt`)
      continue
    }
    errors.push(...validatePair(pair, oldText, newText).map((message) => `${pair.id}: ${message}`))
  }

  for (const kind of PAIR_KINDS) {
    const count = set.pairs.filter((pair) => pair.kind === kind).length
    if (count !== PAIR_TARGETS[kind]) {
      errors.push(`${kind}: ${count} Paare statt ${PAIR_TARGETS[kind]}`)
    }
  }
  const content = set.pairs.filter((pair) => pair.kind === 'inhalt')
  for (const type of ['neu', 'geändert', 'entfallen']) {
    if (!content.some((pair) => pair.changes.some((c) => c.type === type))) {
      errors.push(`inhalt: keine Änderung der Art ${type}`)
    }
  }
  for (const reason of ['umformuliert', 'verschoben']) {
    if (!content.some((pair) => pair.unchanged.some((u) => u.reason === reason))) {
      errors.push(`inhalt: keine Scheinänderung der Art ${reason}`)
    }
  }
  return errors
}

export function validatePair(pair: DiffPair, oldText: string, newText: string): string[] {
  const errors: string[] = []
  const entries = [...pair.changes, ...pair.unchanged]
  const oldQuotes = entries.flatMap((e) => ('old' in e ? [e.old] : []))
  const newQuotes = entries.flatMap((e) => ('new' in e ? [e.new] : []))

  for (const id of duplicates(entries.map((e) => e.id))) errors.push(`${id}: ID mehrfach`)
  if (duplicates(oldQuotes).length > 0 || duplicates(newQuotes).length > 0) {
    errors.push('dieselbe Stelle in zwei Einträgen')
  }
  const checkQuote = (id: string, side: string, text: string, quote: string) =>
    errors.push(...quoteErrors(text, quote).map((message) => `${id} ${side}: ${message}`))
  for (const e of entries) {
    if ('old' in e) checkQuote(e.id, 'alt', oldText, e.old)
    if ('new' in e) checkQuote(e.id, 'neu', newText, e.new)
  }

  for (const c of pair.changes) {
    if (c.type === 'neu' && squash(oldText).includes(squash(c.new))) {
      errors.push(`${c.id}: steht schon in der alten Fassung`)
    }
    if (c.type === 'entfallen' && squash(newText).includes(squash(c.old))) {
      errors.push(`${c.id}: steht noch in der neuen Fassung`)
    }
    if (c.type !== 'geändert') continue
    if (c.scope === undefined) {
      if (squash(c.old) === squash(c.new)) errors.push(`${c.id}: Zitate sind gleich`)
      continue
    }
    if (c.scope.old === c.scope.new) errors.push(`${c.id}: Überschriften sind gleich`)
    if (!isUnder(oldText, c.scope.old, c.old) || !isUnder(newText, c.scope.new, c.new)) {
      errors.push(`${c.id}: Zitat steht nicht unter der Überschrift`)
    }
  }

  for (const u of pair.unchanged) {
    const sameWords = squash(u.old) === squash(u.new)
    const expectSame = ['unverändert', 'layout', 'verschoben'].includes(u.reason)
    if (sameWords !== expectSame) errors.push(`${u.id}: Zitate passen nicht zu ${u.reason}`)
    const samePlace = headingPath(oldText, u.old) === headingPath(newText, u.new)
    if (samePlace === (u.reason === 'verschoben')) {
      errors.push(`${u.id}: Abschnitt passt nicht zu ${u.reason}`)
    }
  }

  const empty = pair.kind === 'layout' || pair.kind === 'tippfehler'
  if (empty !== (pair.changes.length === 0)) {
    errors.push(empty ? 'Diff muss leer sein' : 'Diff darf nicht leer sein')
  }
  switch (pair.kind) {
    case 'layout':
      if (oldText === newText) errors.push('Fassungen sind identisch')
      if (squash(oldText) !== squash(newText)) errors.push('mehr als das Layout geändert')
      break
    case 'tippfehler': {
      const typos = pair.unchanged.filter((u) => u.reason === 'tippfehler')
      const [typo] = typos
      if (typos.length !== 1 || typo === undefined) {
        errors.push('braucht genau einen Tippfehler')
        break
      }
      if (replaceOnce(oldText, typo.old, typo.new) !== newText) {
        errors.push('mehr als der Tippfehler geändert')
      }
      if (!isOneWordFix(typo.old, typo.new)) errors.push('Tippfehler betrifft mehr als ein Wort')
      break
    }
    case 'ueberschrift': {
      const scopes = pair.changes.map((c) => (c.type === 'geändert' ? c.scope : undefined))
      const [scope] = scopes
      if (scope === undefined || scopes.some((s) => s?.old !== scope.old || s.new !== scope.new)) {
        errors.push('braucht überall dieselbe geänderte Überschrift')
        break
      }
      if (replaceOnce(oldText, `${scope.old}\n`, `${scope.new}\n`) !== newText) {
        errors.push('mehr als die Überschrift geändert')
      }
      break
    }
    case 'inhalt':
      errors.push(
        ...undeclared(oldText, newText, oldQuotes).map((n) => `Satz ${n} alt: kein Eintrag`),
      )
      errors.push(
        ...undeclared(newText, oldText, newQuotes).map((n) => `Satz ${n} neu: kein Eintrag`),
      )
      break
  }
  return errors
}

/** Nummern der Sätze, die so nur in `text` stehen und zu keinem Zitat gehören. */
function undeclared(text: string, other: string, quotes: string[]): number[] {
  const known = new Set(sentences(other).map((s) => s.key))
  return sentences(text).flatMap(({ key, sentence }, index) => {
    const covered = quotes.some((q) => sentence.includes(squash(q)) || squash(q).includes(sentence))
    return known.has(key) || covered ? [] : [index + 1]
  })
}

/**
 * Grobe Trennung, die auch Tabellenzeilen und Überschriften einzeln liefert. Der Schlüssel enthält
 * den Überschriftenpfad, damit auch ein stiller Wechsel des Abschnitts auffällt.
 */
function sentences(text: string): { key: string; sentence: string }[] {
  return splitPassages(text).flatMap((passage) =>
    text
      .slice(passage.start, passage.end)
      // Kein Satzende nach einer Ziffer: „2. März“.
      .split(/\n|(?<=[^\d][.!?])\s+/)
      .map(squash)
      .filter((sentence) => sentence !== '')
      .map((sentence) => ({ key: [...passage.headings, sentence].join('\n'), sentence })),
  )
}

function squash(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** Ersetzt ohne Sonderbedeutung von `$` im neuen Text. */
function replaceOnce(text: string, from: string, to: string): string {
  return text.replace(from, () => to)
}

/** Genau ein Wort weicht ab. Zahlen zählen nie als Tippfehler. */
function isOneWordFix(before: string, after: string): boolean {
  const a = squash(before).split(' ')
  const b = squash(after).split(' ')
  const changed = a.flatMap((word, index) => (word === b[index] ? [] : [word + b[index]]))
  return a.length === b.length && changed.length === 1 && !/\d/.test(changed.join(''))
}

function headings(text: string, quote: string): string[] {
  const start = text.indexOf(quote)
  return splitPassages(text).find((p) => p.start <= start && start < p.end)?.headings ?? []
}

function headingPath(text: string, quote: string): string {
  return headings(text, quote).join('\n')
}

function isUnder(text: string, heading: string, quote: string): boolean {
  const line = text.split('\n').includes(heading)
  return line && headings(text, quote).includes(heading.replace(/^#+\s+/, ''))
}
