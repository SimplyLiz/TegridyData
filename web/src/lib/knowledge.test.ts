import { describe, expect, it } from 'vitest'
import type { NotebookView, VersionView } from '../../../src/shared/api.ts'
import type {
  ClaimView,
  ConflictView,
  DecisionView,
  DiffEntry,
  DiffKind,
  KnowledgeRunView,
  KnowledgeView,
} from '../../../src/shared/knowledge.ts'
import {
  conflictTitle,
  contextOf,
  coverageOf,
  decisionRequest,
  evidenceGroups,
  excerptAround,
  figureOf,
  formatValue,
  isCompact,
  isOpen,
  isReconciled,
  missingForClarity,
  orderedClaims,
  outranked,
  pendingOf,
  proposedChoice,
  resolutionText,
  samePeriod,
  sharedFact,
  sortDiff,
  versionStatus,
} from './knowledge.ts'

const version = (id: string, change: Partial<VersionView> = {}): VersionView => ({
  id,
  fileName: `${id}.pdf`,
  kind: 'pdf',
  createdAt: '',
  selected: true,
  documentTextId: `t-${id}`,
  pagesWithoutText: [],
  import: {
    status: 'durchsuchbar',
    step: 'indexieren',
    done: 1,
    total: 1,
    error: null,
    retryable: false,
  },
  ...change,
})

const run = (versionId: string, change: Partial<KnowledgeRunView> = {}): KnowledgeRunView => ({
  versionId,
  step: 'abgleichen',
  status: 'fertig',
  done: 4,
  total: 4,
  error: null,
  retryable: false,
  durationMs: 0,
  ...change,
})

const notebook = (...versions: VersionView[]): NotebookView => ({
  id: 'n',
  name: 'N',
  revision: 1,
  sources: versions.map((v) => ({ id: `s-${v.id}`, title: v.id, suggestion: null, versions: [v] })),
})

const knowledge = (runs: KnowledgeRunView[], available = true): KnowledgeView => ({
  revision: 1,
  runs,
  claims: [],
  conflicts: [],
  decisions: [],
  available,
})

const loaded = (view: KnowledgeView | null, error: string | null = null) => ({
  view,
  error,
  unsupported: false,
})

const claim = (id: string, value: string, change: Partial<ClaimView> = {}): ClaimView => ({
  id,
  subject: 'Enterprise-Tarif',
  attribute: 'Standardpreis',
  value,
  unit: 'Euro',
  basis: 'netto',
  negated: false,
  modality: 'gilt',
  scope: null,
  period: 'Kalenderjahr 2027',
  supported: 'ja',
  place: {
    sourceId: 's',
    versionId: 'v',
    documentTextId: 't',
    title: 'Beschluss',
    kind: 'pdf',
    page: 1,
    start: 0,
    end: 1,
    quoted: 'x',
  },
  active: true,
  state: 'umstritten',
  ...change,
})

const a = claim('a', '54')
const b = claim('b', '62')
const conflict = (change: Partial<ConflictView> = {}): ConflictView => ({
  id: 'k',
  status: 'offen',
  claims: [a, b],
  preferredId: null,
  question: null,
  evidence: [],
  relationIds: ['r1', 'r2'],
  decisionId: null,
  ...change,
})

describe('Stand der Konfliktprüfung', () => {
  const one = notebook(version('a'))

  it('unterscheidet fehlende Auskunft von „kein Widerspruch“', () => {
    expect(coverageOf({ ...loaded(null), unsupported: true }, one).kind).toBe('nicht verfügbar')
    expect(coverageOf(loaded(knowledge([run('a')], false)), one).kind).toBe('nicht verfügbar')
    expect(coverageOf(loaded(null), one).kind).toBe('lädt')
    // Auch ein alter Stand macht aus einem Fehler keine Auskunft.
    expect(coverageOf(loaded(knowledge([run('a')]), 'weg'), one)).toEqual({
      kind: 'fehler',
      message: 'weg',
    })
  })

  it('ist nur vollständig, wenn jede gewählte Fassung abgeglichen ist', () => {
    const two = notebook(version('a'), version('b'))
    expect(coverageOf(loaded(knowledge([run('a'), run('b')])), two)).toEqual({
      kind: 'vollständig',
      total: 2,
    })
    expect(coverageOf(loaded(knowledge([run('a')])), two)).toEqual({
      kind: 'lückenhaft',
      open: 1,
      total: 2,
      failed: 0,
    })
    const extracted = run('b', { step: 'erschliessen' })
    expect(coverageOf(loaded(knowledge([run('a'), extracted])), two).kind).toBe('lückenhaft')
  })

  it('zählt gescheiterte Läufe und nennt laufende', () => {
    const three = notebook(version('a'), version('b'), version('c'))
    const runs = [run('a'), run('b', { status: 'fehler' }), run('c', { status: 'wartet' })]
    expect(coverageOf(loaded(knowledge(runs)), three)).toEqual({
      kind: 'läuft',
      open: 2,
      total: 3,
      failed: 1,
    })
  })

  it('übergeht abgewählte und noch nicht durchsuchbare Fassungen', () => {
    const importing = version('b')
    importing.import = { ...importing.import, status: 'laeuft' }
    const rest = [version('c', { selected: false }), importing]
    expect(coverageOf(loaded(knowledge([run('a')])), notebook(version('a'), ...rest))).toEqual({
      kind: 'vollständig',
      total: 1,
    })
    expect(coverageOf(loaded(knowledge([])), notebook(...rest)).kind).toBe('ohne Quellen')
  })
})

describe('Status einer Fassung', () => {
  const status = (change: Partial<KnowledgeRunView>) =>
    versionStatus(version('a'), loaded(knowledge([run('a', change)])))

  it('nennt Schritt und Fortschritt', () => {
    expect(status({ step: 'erschliessen', status: 'laeuft', done: 3, total: 12 })).toEqual({
      text: 'Durchsuchbar, Wissen wird erschlossen 3 von 12',
      tone: 'läuft',
    })
    expect(status({ status: 'fehler', done: 1 })).toEqual({
      text: 'Durchsuchbar, Abgleichen gescheitert nach 1 von 4',
      tone: 'fehler',
    })
    expect(status({ status: 'wartet' }).tone).toBe('läuft')
    expect(status({}).text).toBe('Durchsuchbar, Wissen erschlossen')
    expect(status({}).tone).toBe('normal')
    expect(status({ step: 'erschliessen' })).toEqual({
      text: 'Durchsuchbar, Wissen noch nicht abgeglichen',
      tone: 'ruhig',
    })
  })

  it('behauptet ohne Auskunft nichts über das Wissen', () => {
    const text = (source: Parameters<typeof versionStatus>[1]) =>
      versionStatus(version('a'), source).text
    expect(text(loaded(null))).toBe('Durchsuchbar')
    expect(text(loaded(null, 'weg'))).toBe('Durchsuchbar, Wissensstand unbekannt')
    expect(text(loaded(knowledge([], false)))).toBe('Durchsuchbar')
    expect(text(loaded(knowledge([])))).toBe('Durchsuchbar, Wissen noch nicht erschlossen')
  })

  it('gilt erst nach dem Abgleichen als abgeglichen', () => {
    expect(isReconciled(undefined)).toBe(false)
    expect(isReconciled(run('a', { step: 'erschliessen' }))).toBe(false)
    expect(isReconciled(run('a'))).toBe(true)
  })
})

describe('Angaben', () => {
  it('setzt die Einheit einmal hinter den Wert', () => {
    expect(formatValue({ value: '54', unit: 'Euro' })).toBe('54\u00a0€')
    expect(formatValue({ value: '54 €', unit: 'EUR' })).toBe('54 €')
    expect(formatValue({ value: '24', unit: 'Monate' })).toBe('24\u00a0Monate')
    expect(formatValue({ value: '1.240', unit: null })).toBe('1.240')
  })

  it('vergleicht Zeiträume ohne Groß- und Kleinschreibung und Leerraum', () => {
    const period = (text: string | null) => ({ period: text })
    expect(samePeriod(period('Kalenderjahr  2027'), period('kalenderjahr 2027 '))).toBe(true)
    expect(samePeriod(period('2026'), period('2027'))).toBe(false)
    expect(samePeriod(period(null), period('2027'))).toBe(false)
  })
})

describe('Konflikte', () => {
  it('nennt die unterlegene Angabe nur bei einem Vorrang', () => {
    expect(outranked(conflict())).toBeNull()
    expect(outranked(conflict({ status: 'aufgelöst', preferredId: 'b' }))).toBe(a)
  })

  it('unterscheidet offene und erledigte Konflikte', () => {
    expect(isOpen(conflict({ status: 'zu klären' }))).toBe(true)
    expect(isOpen(conflict({ status: 'entschieden' }))).toBe(false)
    expect(conflictTitle(conflict())).toBe('Die Quellen widersprechen sich')
    expect(conflictTitle(conflict({ status: 'entschieden' }))).toBe(
      'Von dir entschieden: kein Widerspruch',
    )
    expect(conflictTitle(conflict({ status: 'entschieden', preferredId: 'a' }))).toBe(
      'Von dir entschieden: Vorrang',
    )
  })

  it('zählt, was auf eine Entscheidung wartet', () => {
    const view = knowledge([])
    expect(pendingOf(null)).toBeNull()
    expect(pendingOf({ ...view, conflicts: [conflict({ status: 'aufgelöst' })] })).toBeNull()
    expect(pendingOf({ ...view, conflicts: [conflict(), conflict()] })).toEqual({
      count: 2,
      label: 'offen',
    })
  })

  it('sagt immer, was zur Klärung fehlt', () => {
    expect(missingForClarity(conflict({ question: 'Was gilt?' }))).toEqual(['Was gilt?'])
    const vague = claim('c', '62', { period: null, basis: null })
    expect(missingForClarity(conflict({ claims: [a, vague] }))).toEqual([
      'Mindestens eine Angabe nennt keinen Zeitraum, für den sie gilt.',
      'Nur eine der beiden Angaben nennt eine Bezugsgröße.',
    ])
    expect(missingForClarity(conflict())).toEqual([
      'Keine der erschlossenen Textstellen sagt, welche Angabe Vorrang hat.',
    ])
  })
})

it('stellt Widersprüche voran und trennt Bestätigtes ab', () => {
  const entry = (kind: DiffKind): DiffEntry => ({ kind, before: null, after: null, conflict: null })
  const { changes, confirmed } = sortDiff(
    (['neu', 'bestätigt', 'geändert', 'widerspricht', 'entfallen', 'klärt'] as const).map(entry),
  )
  expect(changes.map(({ kind }) => kind)).toEqual([
    'widerspricht',
    'klärt',
    'geändert',
    'neu',
    'entfallen',
  ])
  expect(confirmed.map(({ kind }) => kind)).toEqual(['bestätigt'])
})

describe('Entscheidungen', () => {
  const snapshot = ({ place, ...rest }: ClaimView) => ({
    ...rest,
    title: place.title,
    quoted: place.quoted,
  })
  const decision = (kind: DecisionView['kind']): DecisionView => ({
    id: 'd',
    kind,
    claims: [snapshot(b), snapshot(a)],
    reason: null,
    createdAt: '',
    revoked: false,
    review: null,
  })

  it('schlägt die frühere Wahl nur vor, wenn sie eindeutig ist', () => {
    const renewed = claim('neu', '62')
    expect(proposedChoice(decision('vorrang'), conflict({ claims: [a, renewed] }))).toEqual({
      kind: 'vorrang',
      preferredId: 'neu',
    })
    const changed = claim('neu', '64')
    expect(proposedChoice(decision('vorrang'), conflict({ claims: [a, changed] }))).toBeNull()
    expect(proposedChoice(decision('vorrang'), conflict({ claims: [b, renewed] }))).toBeNull()
    expect(proposedChoice(decision('verworfen'), conflict())).toEqual({ kind: 'verworfen' })
  })

  it('schickt die bekannten Relationen und die ersetzte Entscheidung mit', () => {
    expect(
      decisionRequest(conflict(), { kind: 'vorrang', preferredId: 'b' }, ' Neuer ', 'd'),
    ).toEqual({
      kind: 'vorrang',
      preferredId: 'b',
      otherId: 'a',
      reason: 'Neuer',
      knownRelationIds: ['r1', 'r2'],
      replaces: 'd',
    })
    expect(decisionRequest(conflict(), { kind: 'verworfen' }, '  ')).toEqual({
      kind: 'verworfen',
      claimIds: ['a', 'b'],
      reason: null,
      knownRelationIds: ['r1', 'r2'],
    })
  })
})

describe('Ausschnitt um eine Stelle', () => {
  const text = 'Eins zwei drei MARKE vier fünf sechs'
  const start = text.indexOf('MARKE')
  const at = { start, end: start + 5, quoted: 'MARKE' }

  it('zeigt kurze Texte ganz', () => {
    expect(excerptAround(text, at)).toEqual({
      before: 'Eins zwei drei ',
      marked: 'MARKE',
      after: ' vier fünf sechs',
    })
  })

  it('schneidet an Wortgrenzen', () => {
    expect(excerptAround(text, at, 8)).toEqual({
      before: '… drei ',
      marked: 'MARKE',
      after: ' vier …',
    })
  })

  it('zeigt nichts, wenn der Wortlaut dort nicht steht', () => {
    expect(excerptAround(text, { ...at, quoted: 'ANDERS' })).toBeNull()
    expect(excerptAround(text, { ...at, end: 999 })).toBeNull()
  })
})

describe('Konflikt untersuchen', () => {
  const at = (documentTextId: string, start: number, end: number) => ({
    ...a.place,
    documentTextId,
    title: documentTextId,
    start,
    end,
  })
  const old = claim('a', '54', { place: at('alt', 20, 40), state: 'überholt' })
  const valid = claim('b', '62', { place: at('neu', 20, 40), state: 'kein Widerspruch bekannt' })
  const settled = (change: Partial<ConflictView> = {}) =>
    conflict({ status: 'aufgelöst', claims: [old, valid], preferredId: 'b', ...change })
  const roles = (view: ConflictView) =>
    evidenceGroups(view).map(({ role, passages }) => [role, passages.length])
  const titleOf = ({ title }: { title: string }) => title

  it('trennt den Betrag vom Zusatz, aber keine Spannen und Daten', () => {
    const figure = (value: string, unit: string | null = null) => figureOf({ value, unit })
    expect(figure('54 Euro netto pro Organisation')).toEqual({
      main: '54 €',
      rest: 'netto pro Organisation',
    })
    expect(figure('1.240,50 €').main).toBe('1.240,50 €')
    expect(figure('54 Euro bis 62 Euro')).toEqual({ main: '54 Euro bis 62 Euro', rest: '' })
    expect(figure('31. Dezember 2026').main).toBe('31. Dezember 2026')
    expect(figure('3 Europaletten').main).toBe('3 Europaletten')
    expect(figure('54', 'Euro').main).toBe('54 €')
  })

  it('wiederholt die Bezugsgröße nicht und lässt nichts weg', () => {
    const value = '54 Euro netto pro Organisation'
    const context = (basis: string | null) => contextOf({ value, unit: null, basis })
    expect(context('pro Organisation, netto')).toBe('netto pro Organisation')
    expect(context('pro Monat')).toBe('netto pro Organisation, pro Monat')
    expect(context(null)).toBe('netto pro Organisation')
    expect(contextOf({ value: '54', unit: 'Euro', basis: null })).toBeNull()
  })

  it('nennt gemeinsame Angaben nur, wenn sie wirklich gleich sind', () => {
    expect(sharedFact(conflict(), 'period')).toEqual({ kind: 'gleich', text: 'Kalenderjahr 2027' })
    expect(sharedFact(conflict(), 'scope')).toEqual({ kind: 'fehlt' })
    const other = conflict({ claims: [a, { ...b, period: null }] })
    expect(sharedFact(other, 'period')).toEqual({ kind: 'verschieden' })
  })

  it('stellt nur bei einem Vorrang um', () => {
    expect(orderedClaims(conflict())).toEqual([a, b])
    expect(orderedClaims(settled({ claims: [valid, old] }))).toEqual([old, valid])
  })

  it('ordnet Belege nach Dokument und Position und verliert keinen', () => {
    const view = settled({
      evidence: [
        at('alt', 20, 40), // die überholte Aussage selbst
        at('alt', 50, 60), // anderes aus dem überholten Dokument
        at('neu', 10, 40), // enthält die geltende Aussage
        at('klarstellung', 0, 10),
        at('klarstellung', 30, 50),
      ],
    })
    expect(roles(view)).toEqual([
      ['ursprünglich', 1],
      ['konkurrierend', 1],
      ['auflösung', 2],
      ['weitere', 2],
    ])
    expect(evidenceGroups(view)[0]?.passages[0]?.alsoResolves).toBe(true)
    expect(evidenceGroups(view)[1]?.passages[0]?.alsoResolves).toBe(false)
  })

  it('zeigt den einzigen Beleg als Auflösung, auch wenn er die Aussage selbst ist', () => {
    expect(roles(settled({ evidence: [at('neu', 20, 40)] }))).toEqual([
      ['ursprünglich', 1],
      ['konkurrierend', 1],
      ['auflösung', 1],
    ])
  })

  it('macht ohne Textbeleg keine Aussage zur ursprünglichen', () => {
    expect(roles(conflict())).toEqual([['aussagen', 2]])
    expect(roles(settled({ status: 'entschieden' }))).toEqual([['aussagen', 2]])
  })

  it('fasst das Ergebnis zusammen, ohne mehr zu behaupten', () => {
    expect(resolutionText(settled(), titleOf)).toBe('62 € hat Vorrang vor 54 €.')
    expect(resolutionText(settled({ preferredId: null }), titleOf)).toBe(
      'Beide Angaben gelten nebeneinander.',
    )
    const partly = { ...old, state: 'teilweise überholt' as const }
    expect(resolutionText(settled({ claims: [partly, valid] }), titleOf)).toContain(
      'nur für einen Teil',
    )
    const same = settled({ claims: [old, { ...valid, value: '54' }] })
    expect(resolutionText(same, titleOf)).toBe(
      'Die Angabe aus „neu“ hat Vorrang vor der aus „alt“.',
    )
    const long = { ...valid, value: 'ausschließlich der Beschluss BR-042', unit: null }
    expect(isCompact(settled({ claims: [old, long] }))).toBe(false)
    expect(resolutionText(settled({ claims: [old, long] }), titleOf)).toContain('„neu“')
  })
})
