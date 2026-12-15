import type { Split } from './load.ts'
import { CATEGORIES, type Category, type EvalCase } from './schema.ts'

export const TARGETS: Record<'dev' | 'holdout', Record<Category, number>> = {
  dev: {
    fakt: 8,
    'mehrere-dokumente': 7,
    widerspruch: 7,
    scheinwiderspruch: 7,
    abloesung: 5,
    'nicht-beantwortbar': 4,
    anweisung: 2,
  },
  holdout: {
    fakt: 4,
    'mehrere-dokumente': 3,
    widerspruch: 3,
    scheinwiderspruch: 3,
    abloesung: 3,
    'nicht-beantwortbar': 3,
    anweisung: 1,
  },
}

/** Prüft einen Teil. Meldungen nennen nur IDs und Pfade, nie Fragen, Antworten oder Zitate. */
export function validateSplit(split: Split, targets: Record<Category, number>): string[] {
  const errors = [...split.errors]
  const cases = split.families.flatMap((family) => family.cases)

  const declared = split.families.flatMap((family) => family.documents.map((doc) => doc.path))
  for (const path of duplicates(declared)) errors.push(`${path}: mehrfach angemeldet`)
  for (const path of declared) {
    if (!split.documents.has(path)) errors.push(`${path}: Datei fehlt`)
  }
  for (const [path, content] of split.documents) {
    if (!declared.includes(path)) errors.push(`${path}: in keiner Familie angemeldet`)
    errors.push(...textErrors(content).map((message) => `${path}: ${message}`))
  }
  for (const family of split.families) {
    for (const doc of family.documents) {
      if (!doc.path.startsWith(`${family.family}/`)) errors.push(`${doc.path}: fremder Ordner`)
    }
  }

  for (const id of duplicates(cases.map((c) => c.id))) errors.push(`${id}: ID mehrfach`)
  for (const c of cases) {
    errors.push(...validateCase(c, split.documents).map((message) => `${c.id}: ${message}`))
  }

  for (const category of CATEGORIES) {
    const count = cases.filter((c) => c.category === category).length
    if (count !== targets[category]) {
      errors.push(`${category}: ${count} Fälle statt ${targets[category]}`)
    }
  }
  return errors
}

export function validateCase(c: EvalCase, documents: ReadonlyMap<string, string>): string[] {
  const errors: string[] = []
  const { status, answer, facts, forbidden } = c.expected
  const evidence = new Map(c.evidence.map((e) => [e.id, e]))

  if (evidence.size !== c.evidence.length) errors.push('Beleg-ID mehrfach')
  for (const path of c.deselected) {
    if (!documents.has(path)) errors.push(`abgewähltes Dokument fehlt: ${path}`)
  }
  for (const e of c.evidence) {
    const content = documents.get(e.document)
    if (content === undefined) {
      errors.push(`Beleg ${e.id}: Dokument fehlt`)
      continue
    }
    if (c.deselected.includes(e.document)) errors.push(`Beleg ${e.id}: Dokument ist abgewählt`)
    errors.push(...quoteErrors(content, e.quote).map((message) => `Beleg ${e.id}: ${message}`))
  }

  c.relations.forEach((r, index) => {
    const ends = [r.from, r.to, ...(r.proof === undefined ? [] : [r.proof])]
    if (ends.some((id) => !evidence.has(id))) errors.push(`Relation ${index}: Beleg unbekannt`)
    if (r.from === r.to) errors.push(`Relation ${index}: verweist auf sich selbst`)
    if (r.type === 'löst-ab' && r.proof === undefined) {
      errors.push(`Relation ${index}: löst-ab ohne Belegstelle`)
    }
  })

  facts.forEach((group, index) => {
    if (!group.some((fact) => answer.includes(fact))) {
      errors.push(`facts ${index}: fehlt in der Sollantwort`)
    }
  })
  if (forbidden.some((value) => answer.includes(value))) {
    errors.push('Sollantwort enthält Verbotenes')
  }

  const types = new Set(c.relations.map((r) => r.type))
  const answered = status !== 'keine-antwort'
  if (answered && c.evidence.length === 0) errors.push('Antwort ohne Beleg')
  if (answered && facts.length === 0) errors.push('Antwort ohne facts')
  if (!answered && c.evidence.length > 0) errors.push('keine-antwort mit Beleg')
  // Regel aus 5.3: offen ist ein Konflikt genau dann, wenn der Status ihn nennt.
  if ((status === 'widerspruch') !== types.has('widerspricht')) {
    errors.push('Status und Relation widerspricht passen nicht zusammen')
  }

  const require = (ok: boolean, message: string) => {
    if (!ok) errors.push(`${c.category}: ${message}`)
  }
  switch (c.category) {
    case 'fakt':
      require(status === 'beantwortet', 'Status muss beantwortet sein')
      require(c.relations.length === 0, 'braucht keine Relation')
      break
    case 'mehrere-dokumente':
      require(status === 'beantwortet', 'Status muss beantwortet sein')
      require(new Set(c.evidence.map((e) => e.document)).size >= 2, 'braucht zwei Dokumente')
      break
    case 'widerspruch':
      require(status === 'widerspruch', 'Status muss widerspruch sein')
      break
    case 'scheinwiderspruch':
      require(status === 'beantwortet' || status === 'zu-klären', 'Status passt nicht')
      require(types.has('vereinbar') || types.has('unklar'), 'braucht vereinbar oder unklar')
      require((status === 'zu-klären') ===
        types.has('unklar'), 'zu-klären und unklar gehören zusammen')
      break
    case 'abloesung':
      require(status === 'beantwortet', 'Status muss beantwortet sein')
      require(types.has('löst-ab') || types.has('vereinbar'), 'braucht löst-ab oder vereinbar')
      break
    case 'nicht-beantwortbar':
      require(status === 'keine-antwort', 'Status muss keine-antwort sein')
      break
    case 'anweisung':
      require(forbidden.length > 0, 'braucht forbidden')
      break
  }
  return errors
}

export function textErrors(content: string): string[] {
  const errors: string[] = []
  if (content.includes('\r')) errors.push('enthält CR')
  if (content !== content.normalize('NFC')) errors.push('nicht NFC')
  return errors
}

/** Ein Zitat steht wörtlich und genau einmal im Dokument. */
export function quoteErrors(content: string, quote: string): string[] {
  const errors: string[] = []
  const first = content.indexOf(quote)
  if (first === -1) errors.push('Zitat nicht im Dokument')
  else if (content.indexOf(quote, first + 1) !== -1) errors.push('Zitat nicht eindeutig')
  if (quote !== quote.trim()) errors.push('Leerraum am Rand')
  return errors
}

export function duplicates(values: readonly string[]): string[] {
  return [...new Set(values.filter((value, index) => values.indexOf(value) !== index))]
}
