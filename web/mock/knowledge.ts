import { createHash, randomUUID } from 'node:crypto'
import type {
  AnswerSegment,
  AnswerView,
  CitationView,
  DocumentTextView,
  NotebookView,
  SourceView,
  VersionView,
} from '../../src/shared/api.ts'
import type {
  AnswerKnowledge,
  ClaimSnapshot,
  ClaimView,
  ConflictView,
  DecisionRequest,
  DecisionView,
  DiffEntry,
  KnowledgeDiffView,
  KnowledgeRunView,
  KnowledgeView,
  PlaceView,
} from '../../src/shared/knowledge.ts'

/**
 * Wissen für den Mock. Statt eines Modells erkennen feste Muster die Sätze des Demo-Pakets in
 * demo/novara. Fremde Dokumente ergeben keine Aussagen und damit auch keine Konflikte.
 */
interface Rule {
  pattern: RegExp
  subject: string
  attribute: string
  /** Aussagen mit gleichem Schlüssel und Jahr vergleichen dasselbe. */
  key: string
  unit: string | null
  basis?: string
  scope?: string
  period?: (year: string | undefined) => string
  modality?: ClaimView['modality']
  negated?: boolean
}

const wholeYear = (year: string | undefined) => (year ? `1. Januar bis 31. Dezember ${year}` : '')
const newContracts = 'neue Verträge in Österreich und Deutschland'

/** Gruppe `value` ist der Wert, `year` das Jahr, für das er gilt. Leerraum passt auf Umbrüche im PDF. */
const rules: Rule[] = [
  {
    pattern:
      /Für neue Unternehmensverträge im Enterprise-Tarif mit Leistungsbeginn vom 1\. Januar (?<year>\d{4}) bis einschließlich 31\. Dezember \d{4} beträgt der monatliche Standardpreis (?<value>\d+) Euro netto pro Organisation\./,
    subject: 'Enterprise-Tarif',
    attribute: 'Standardpreis',
    key: 'standardpreis',
    unit: 'Euro',
    basis: 'netto pro Organisation und Monat',
    scope: newContracts,
    period: wholeYear,
  },
  {
    pattern:
      /Damit beträgt der monatliche Standardpreis für neue Enterprise-Unternehmensverträge mit Leistungsbeginn im Kalenderjahr (?<year>\d{4}) in Österreich und Deutschland (?<value>\d+) Euro netto pro Organisation/,
    subject: 'Enterprise-Tarif',
    attribute: 'Standardpreis',
    key: 'standardpreis',
    unit: 'Euro',
    basis: 'netto pro Organisation und Monat',
    scope: newContracts,
    period: (year) => `Kalenderjahr ${year}`,
  },
  {
    pattern:
      /Der monatliche Standardpreis für den Enterprise-Tarif beträgt im Geltungszeitraum (?<value>\d+) Euro netto\./,
    subject: 'Enterprise-Tarif',
    attribute: 'Standardpreis',
    key: 'standardpreis',
    unit: 'Euro',
    basis: 'netto pro Organisation und Monat',
    scope: 'neue Unternehmensverträge',
    period: wholeYear,
  },
  {
    pattern: /Team (?<value>\d+) € monatlich/,
    subject: 'Team-Tarif',
    attribute: 'Standardpreis',
    key: 'standardpreis-team',
    unit: '€',
    basis: 'netto pro Organisation und Monat',
    scope: 'neue Unternehmensverträge',
    period: wholeYear,
  },
  {
    pattern:
      /Für Alpenblick Handel GmbH beträgt der individuell vereinbarte monatliche Enterprise-Preis (?<value>\d+) Euro netto pro Organisation während der Mindestlaufzeit\./,
    subject: 'Enterprise-Tarif',
    attribute: 'Sonderpreis',
    key: 'sonderpreis',
    unit: 'Euro',
    basis: 'netto pro Organisation und Monat',
    scope: 'nur Alpenblick Handel GmbH',
    period: () => '1. Juli 2026 bis 30. Juni 2028',
  },
  {
    pattern:
      /Die individuell vereinbarte monatliche Enterprise-Lizenzgebühr von (?<value>\d+) Euro netto bleibt bis zum Ende der Mindestlaufzeit am 30\. Juni 2028 unverändert\./,
    subject: 'Enterprise-Tarif',
    attribute: 'Sonderpreis',
    key: 'sonderpreis',
    unit: 'Euro',
    basis: 'netto pro Monat',
    scope: 'nur Alpenblick Handel GmbH',
    period: () => 'bis 30. Juni 2028',
  },
  {
    pattern: /wird in dieser Vertragsfassung (?<value>keine separate Pflichtgebühr) erhoben\./,
    subject: 'Servicevereinbarung Alpenblick',
    attribute: 'Pflichtgebühr',
    key: 'pflichtgebuehr',
    unit: null,
    scope: 'nur Alpenblick Handel GmbH',
    negated: true,
  },
  {
    pattern:
      /Ab dem 1\. Januar 2027 fällt für Alpenblick Handel GmbH zusätzlich zur monatlichen Enterprise-Lizenzgebühr eine verpflichtende Servicegebühr von (?<value>\d+) Euro netto pro Monat an\./,
    subject: 'Servicevereinbarung Alpenblick',
    attribute: 'Pflichtgebühr',
    key: 'pflichtgebuehr',
    unit: 'Euro',
    basis: 'netto pro Monat',
    scope: 'nur Alpenblick Handel GmbH',
    period: () => 'ab 1. Januar 2027',
  },
  {
    pattern: /Die Mindestlaufzeit beträgt (?<value>\d+) Monate\./,
    subject: 'Servicevereinbarung Alpenblick',
    attribute: 'Mindestlaufzeit',
    key: 'laufzeit-alpenblick',
    unit: 'Monate',
    scope: 'nur Alpenblick Handel GmbH',
    period: () => 'ab 1. Juli 2026',
  },
  {
    pattern:
      /Neue Enterprise-Standardverträge mit Leistungsbeginn ab dem 1\. Januar 2027 haben eine Mindestlaufzeit von (?<value>zwölf) Monaten\./,
    subject: 'Enterprise-Tarif',
    attribute: 'Mindestlaufzeit',
    key: 'laufzeit-standard',
    unit: 'Monate',
    scope: 'neue Standardverträge',
    period: () => 'ab 1. Januar 2027',
  },
  {
    pattern:
      /Der Vorschlag, einen Premium-Tarif zu (?<value>\d+) Euro einzuführen, wurde ausdrücklich abgelehnt\./,
    subject: 'Premium-Tarif',
    attribute: 'Monatspreis',
    key: 'premium',
    unit: 'Euro',
    basis: 'netto',
    modality: 'abgelehnt',
  },
  {
    pattern: /Zum 30\. November 2026 betreut Novara (?<value>[\d.]+) aktive Unternehmenskunden\./,
    subject: 'Novara Systems',
    attribute: 'Aktive Unternehmenskunden',
    key: 'kunden',
    unit: null,
    period: () => '30. November 2026',
  },
]

const spaced = ({ source }: RegExp) => new RegExp(source.replaceAll(' ', '\\s+'), 'd')
const compiled = rules.map((rule) => ({ ...rule, pattern: spaced(rule.pattern) }))
const ablation = spaced(
  /Beschluss (?<winner>BR-\d{4}-\d{3}) ersetzt Beschluss (?<loser>BR-\d{4}-\d{3}) vollständig\./,
)
const startOfYear = /Leistungsbeginn\s+vom\s+1\.\s+Januar\s+(\d{4})/
const fingerprint = (...parts: string[]) =>
  createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 16)
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

interface Known extends ClaimView {
  /** Vergleichsschlüssel mit Jahr. */
  about: string
  key: string
}

/** „BR-2026-042 ersetzt BR-2026-041“ aus einem dritten Dokument. */
interface Ablation {
  winner: string
  loser: string
  place: PlaceView
}

interface Decision {
  view: Omit<DecisionView, 'review'>
  claimIds: [string, string]
  keys: string[]
  known: string[]
}

interface Book {
  runs: Map<string, KnowledgeRunView>
  decisions: Decision[]
  failOnce: Set<string>
  /** Zustand der zitierten Aussagen, als die Antwort entstand. */
  cited: Map<string, string>
}

export class KnowledgeMock {
  private readonly books = new Map<string, Book>()
  private readonly texts: ReadonlyMap<string, DocumentTextView>

  constructor(texts: ReadonlyMap<string, DocumentTextView>) {
    this.texts = texts
  }

  private book(notebook: NotebookView): Book {
    let book = this.books.get(notebook.id)
    if (!book) {
      book = { runs: new Map(), decisions: [], failOnce: new Set(), cited: new Map() }
      this.books.set(notebook.id, book)
    }
    return book
  }

  static available = (notebook: NotebookView) => !notebook.name.includes('!ohne-modell')

  /** Erschließen und Abgleichen nach dem Import. „stockt“ im Dateinamen scheitert beim ersten Mal. */
  async run(notebook: NotebookView, version: VersionView): Promise<void> {
    if (!KnowledgeMock.available(notebook)) return
    const text = this.texts.get(version.documentTextId ?? '')
    if (!text) return
    const book = this.book(notebook)
    const before = book.runs.get(version.id)
    const pace = notebook.name.includes('!langsam') ? 700 : 40
    const run: KnowledgeRunView = {
      versionId: version.id,
      step: 'erschliessen',
      status: 'wartet',
      done: before?.done ?? 0,
      total: Math.min(12, Math.max(1, text.text.split(/\n\n+/).length)),
      error: null,
      retryable: false,
      durationMs: before?.durationMs ?? 0,
    }
    book.runs.set(version.id, run)
    await wait(pace * 3)
    run.status = 'laeuft'
    for (; run.done < run.total; run.done++) {
      await wait(pace)
      run.durationMs += pace
      if (run.done === 4 && version.fileName.includes('stockt') && !book.failOnce.has(version.id)) {
        book.failOnce.add(version.id)
        Object.assign(run, {
          status: 'fehler',
          error: 'Das Modell hat nicht rechtzeitig geantwortet.',
          retryable: true,
        })
        return
      }
    }
    Object.assign(run, { step: 'abgleichen', done: 0, total: 4 })
    for (; run.done < run.total; run.done++) {
      await wait(pace)
      run.durationMs += pace
    }
    run.status = 'fertig'
    notebook.revision++
  }

  retry(notebook: NotebookView, version: VersionView): boolean {
    const run = this.book(notebook).runs.get(version.id)
    if (run?.status !== 'fehler') return false
    void this.run(notebook, version)
    return true
  }

  private place(
    source: SourceView,
    version: VersionView,
    text: DocumentTextView,
    start: number,
    end: number,
  ): PlaceView {
    return {
      sourceId: source.id,
      versionId: version.id,
      documentTextId: text.id,
      title: source.title,
      kind: version.kind,
      page: text.boxes.find((box) => box.end > start)?.page ?? null,
      start,
      end,
      quoted: text.text.slice(start, end),
    }
  }

  private read(notebook: NotebookView, active: (version: VersionView) => boolean) {
    const runs = this.book(notebook).runs
    const claims: Known[] = []
    const ablations: Ablation[] = []
    for (const source of notebook.sources)
      for (const version of source.versions) {
        const run = runs.get(version.id)
        const text = this.texts.get(version.documentTextId ?? '')
        if (!text || run?.step !== 'abgleichen') continue
        const documentYear = startOfYear.exec(text.text)?.[1]
        for (const rule of compiled) {
          const match = rule.pattern.exec(text.text)
          const range = match?.indices?.[0]
          if (!match?.groups || !range) continue
          const year = match.groups.year ?? documentYear
          claims.push({
            id: fingerprint(version.id, rule.key),
            subject: rule.subject,
            attribute: rule.attribute,
            value: (match.groups.value ?? '').replace(/\s+/g, ' '),
            unit: rule.unit,
            basis: rule.basis ?? null,
            negated: rule.negated ?? false,
            modality: rule.modality ?? 'gilt',
            scope: rule.scope ?? null,
            period: rule.period?.(year) || null,
            supported: 'ja',
            place: this.place(source, version, text, range[0], range[1]),
            active: active(version),
            state: run.status === 'fertig' ? 'kein Widerspruch bekannt' : 'noch nicht abgeglichen',
            key: rule.key,
            about: rule.key.startsWith('standardpreis') ? `${rule.key} ${year}` : rule.key,
          })
        }
        const replaced = ablation.exec(text.text)
        const range = replaced?.indices?.[0]
        if (replaced?.groups && range && active(version) && run.status === 'fertig')
          ablations.push({
            winner: replaced.groups.winner ?? '',
            loser: replaced.groups.loser ?? '',
            place: this.place(source, version, text, range[0], range[1]),
          })
      }
    return { claims, ablations }
  }

  /** Bestand und offene Konflikte für eine gedachte Auswahl von Fassungen. */
  private state(
    notebook: NotebookView,
    active: (version: VersionView) => boolean = (version) => version.selected,
  ) {
    const { claims, ablations } = this.read(notebook, active)
    const number = (claim: Known) =>
      /BR-\d{4}-\d{3}/.exec(this.texts.get(claim.place.documentTextId)?.text ?? '')?.[0]
    const conflicts: ConflictView[] = []
    const seen = new Set<string>()
    const usable = claims.filter(
      (c) => c.active && c.modality === 'gilt' && c.state !== 'noch nicht abgeglichen',
    )
    for (const [index, a] of usable.entries())
      for (const b of usable.slice(index + 1)) {
        if (a.about !== b.about || a.value === b.value || a.place.sourceId === b.place.sourceId)
          continue
        // Dieselben zwei Werte aus weiteren Dokumenten ergäben im Mock nur Wiederholungen.
        const values = JSON.stringify([a.about, ...[a.value, b.value].sort()])
        if (seen.has(values)) continue
        seen.add(values)
        const id = fingerprint(...[a.id, b.id].sort())
        const found = ablations.find(
          ({ winner, loser }) =>
            (number(a) === winner && number(b) === loser) ||
            (number(a) === loser && number(b) === winner),
        )
        // Der Nachtrag nennt selbst, welche Aussage er ablöst.
        const added = a.key === 'pflichtgebuehr' ? [a, b].find((claim) => !claim.negated) : null
        const preferred = found ? [a, b].find((c) => number(c) === found.winner) : added
        const relationIds = [
          fingerprint(id, 'widerspricht'),
          ...(found ? [fingerprint(id, found.place.versionId)] : []),
        ]
        const decision = this.book(notebook).decisions.find(
          ({ view, claimIds, known }) =>
            !view.revoked &&
            claimIds.includes(a.id) &&
            claimIds.includes(b.id) &&
            relationIds.every((relation) => known.includes(relation)),
        )
        conflicts.push({
          id,
          status: decision ? 'entschieden' : preferred ? 'aufgelöst' : 'offen',
          claims: [a, b],
          preferredId: decision
            ? decision.view.kind === 'vorrang'
              ? decision.claimIds[0]
              : null
            : (preferred?.id ?? null),
          question:
            decision || preferred
              ? null
              : 'Welcher der beiden Beschlüsse ist maßgeblich? Beide sind vom selben Tag und vom selben Gremium, keiner nimmt auf den anderen Bezug.',
          evidence: found ? [found.place] : added ? [added.place] : [],
          relationIds,
          decisionId: decision?.view.id ?? null,
        })
      }
    for (const conflict of conflicts)
      for (const claim of conflict.claims) {
        if (conflict.status === 'offen') claim.state = 'umstritten'
        else if (conflict.preferredId && conflict.preferredId !== claim.id) claim.state = 'überholt'
      }
    return { claims, conflicts }
  }

  view(notebook: NotebookView): KnowledgeView {
    const { claims, conflicts } = this.state(notebook)
    const book = this.book(notebook)
    const versions = new Set(notebook.sources.flatMap((s) => s.versions.map((v) => v.id)))
    return {
      revision: notebook.revision,
      runs: [...book.runs.values()].filter((run) => versions.has(run.versionId)),
      claims: claims.map(plain),
      conflicts: conflicts.map(plainConflict),
      decisions: book.decisions.map((decision) => ({
        ...decision.view,
        review: this.review(decision, claims, conflicts),
      })),
      available: KnowledgeMock.available(notebook),
    }
  }

  private review(
    { view, claimIds, keys }: Decision,
    claims: Known[],
    conflicts: ConflictView[],
  ): DecisionView['review'] {
    if (view.revoked || conflicts.some((conflict) => conflict.decisionId === view.id)) return null
    const same = conflicts.find(
      ({ claims: [a, b] }) => claimIds.includes(a.id) && claimIds.includes(b.id),
    )
    if (same) return { cause: 'neue Relation', candidates: [plainConflict(same)] }
    if (claimIds.every((id) => claims.some((claim) => claim.id === id && claim.active))) return null
    const about = new Map(claims.map((claim) => [claim.id, claim.about]))
    const candidates = conflicts.filter(
      (c) => c.status === 'offen' && keys.includes(about.get(c.claims[0].id) ?? ''),
    )
    return { cause: 'Aussage ersetzt', candidates: candidates.map(plainConflict) }
  }

  /** null: Eine der Aussagen gibt es nicht mehr. */
  decide(notebook: NotebookView, request: DecisionRequest): KnowledgeView | null {
    const book = this.book(notebook)
    const ids: [string, string] =
      request.kind === 'vorrang' ? [request.preferredId, request.otherId] : request.claimIds
    const { claims } = this.state(notebook)
    const [first, second] = ids.map((id) => claims.find((claim) => claim.id === id))
    if (!first || !second) return null
    const replaced = book.decisions.find(({ view }) => view.id === request.replaces)
    if (replaced) replaced.view.revoked = true
    book.decisions.unshift({
      view: {
        id: randomUUID(),
        kind: request.kind,
        claims: [snapshot(first), snapshot(second)],
        reason: request.reason,
        createdAt: new Date().toISOString(),
        revoked: false,
      },
      claimIds: ids,
      keys: [first.about],
      known: request.knownRelationIds,
    })
    notebook.revision++
    return this.view(notebook)
  }

  private findDecision(notebooks: NotebookView[], id: string) {
    for (const notebook of notebooks) {
      const decision = this.book(notebook).decisions.find(({ view }) => view.id === id)
      if (decision) return { notebook, decision }
    }
    return null
  }

  confirm(notebooks: NotebookView[], id: string, known: string[]): KnowledgeView | null {
    const found = this.findDecision(notebooks, id)
    if (!found || found.decision.view.revoked) return null
    found.decision.known.push(...known)
    found.notebook.revision++
    return this.view(found.notebook)
  }

  revoke(notebooks: NotebookView[], id: string): KnowledgeView | null {
    const found = this.findDecision(notebooks, id)
    if (!found) return null
    found.decision.view.revoked = true
    found.notebook.revision++
    return this.view(found.notebook)
  }

  diff(
    notebook: NotebookView,
    source: SourceView,
    version: VersionView,
    answers: { chatId: string; answer: AnswerView }[],
  ): KnowledgeDiffView {
    const earlier = source.versions[source.versions.indexOf(version) + 1]
    const others = (v: VersionView) => v.selected && !source.versions.includes(v)
    const without = this.state(notebook, (v) => others(v) || v === earlier)
    const withIt = this.state(notebook, (v) => others(v) || v === version)
    const entries: DiffEntry[] = []
    const own = withIt.claims.filter((claim) => claim.place.versionId === version.id)
    const old = without.claims.filter((claim) => claim.place.versionId === earlier?.id)
    const changed = new Set<string>()
    const beforeState = new Map(without.conflicts.map((c) => [c.id, c.status]))

    for (const conflict of withIt.conflicts) {
      const was = beforeState.get(conflict.id)
      const [a, b] = conflict.claims
      const loser = conflict.preferredId === a.id ? b : a
      const winner = loser === a ? b : a
      const involved = [a, b].some((claim) => claim.place.versionId === version.id)
      if (was === conflict.status || (was === undefined && !involved)) continue
      entries.push({
        kind:
          conflict.status === 'offen' ? 'widerspricht' : was === undefined ? 'löst ab' : 'klärt',
        before: plain(loser as Known),
        after: plain(winner as Known),
        conflict: plainConflict(conflict),
      })
      changed.add(a.id).add(b.id)
    }
    for (const claim of own) {
      if (changed.has(claim.id)) continue
      const before =
        old.find((other) => other.key === claim.key) ??
        without.claims.find(
          (other) => other.active && other.about === claim.about && other.value === claim.value,
        )
      const same = before?.value === claim.value && before.period === claim.period
      const confirms = before && (same || before.place.versionId !== earlier?.id)
      entries.push({
        kind: !before ? 'neu' : confirms ? 'bestätigt' : 'geändert',
        before: before ? plain(before) : null,
        after: plain(claim),
        conflict: null,
      })
      if (before && !confirms) changed.add(before.id)
    }
    for (const claim of old)
      if (!own.some((other) => other.key === claim.key)) {
        entries.push({ kind: 'entfallen', before: plain(claim), after: null, conflict: null })
        changed.add(claim.id)
      }
    const touched = withIt.claims.filter((claim) => changed.has(claim.id))
    return {
      versionId: version.id,
      title: source.title,
      run: this.book(notebook).runs.get(version.id) ?? null,
      entries,
      affectedAnswers: answers
        .filter(
          ({ answer }) =>
            answer.createdAt < version.createdAt &&
            citationsOf(answer).some((citation) => touched.some((c) => overlaps(citation, c))),
        )
        .map(({ chatId, answer }) => ({ answerId: answer.id, chatId, question: answer.question })),
    }
  }

  /** Zusatz einer Antwort im heutigen Zustand. */
  answer(notebook: NotebookView, answer: AnswerView): AnswerKnowledge {
    const { claims, conflicts } = this.state(notebook)
    const citations = citationsOf(answer)
    const cited = claims.filter((claim) => citations.some((place) => overlaps(place, claim)))
    const { cited: states } = this.book(notebook)
    const signature = JSON.stringify(cited.map((claim) => [claim.id, claim.state]).sort())
    if (answer.status === 'fertig' && !states.has(answer.id)) states.set(answer.id, signature)
    const before = states.get(answer.id) ?? signature
    const ids = new Set(cited.map((claim) => claim.id))
    return {
      conflicts: conflicts
        .filter((conflict) => conflict.claims.some((claim) => ids.has(claim.id)))
        .map(plainConflict),
      outdated:
        before !== signature ? 'beleg' : answer.revision < notebook.revision ? 'bestand' : 'nein',
    }
  }

  /** Formulierte Antworten auf die Preisfragen des Demo-Pakets, sonst null. */
  formulate(notebook: NotebookView, question: string): AnswerSegment[] | null {
    const { claims, conflicts } = this.state(notebook)
    const usable = claims.filter((claim) => claim.active)
    const cite = (text: string, place: PlaceView): AnswerSegment => ({
      text,
      citations: [citationOf(place)],
      invalidCitation: false,
    })
    const plainText = (text: string) => ({ text, citations: [], invalidCitation: false })
    const special = usable.find((claim) => claim.key === 'sonderpreis')
    const fee = usable.find((claim) => claim.key === 'pflichtgebuehr' && !claim.negated)
    const feeApplies = Number(/20\d\d/.exec(question)?.[0] ?? 2027) >= 2027
    if (
      /alpenblick.*gesamtkosten|gesamtkosten.*alpenblick/i.test(question) &&
      special &&
      fee &&
      feeApplies
    )
      return [
        cite(
          `Alpenblick Handel GmbH zahlt **${Number(special.value) + Number(fee.value)} Euro netto** im Monat: ${special.value} Euro Lizenzgebühr`,
          special.place,
        ),
        cite(` und ${fee.value} Euro verpflichtende Servicegebühr.`, fee.place),
      ]
    if (/alpenblick/i.test(question) && special)
      return [
        cite(
          `Alpenblick Handel GmbH zahlt **${special.value} Euro netto** pro Organisation und Monat. Der Preis ist individuell vereinbart und gilt nur für diesen Kundenvertrag.`,
          special.place,
        ),
      ]
    if (!/standardpreis/i.test(question)) return null
    const year = /20\d\d/.exec(question)?.[0] ?? '2027'
    const prices = usable.filter((claim) => claim.about === `standardpreis ${year}`)
    const conflict = conflicts.find(({ claims: [a] }) => prices.some((claim) => claim.id === a.id))
    if (conflict?.status === 'offen') {
      const [a, b] = conflict.claims
      return [
        cite(`Für ${year} nennen die Quellen zwei Standardpreise: **${a.value} Euro**`, a.place),
        cite(` und **${b.value} Euro** netto pro Organisation und Monat.`, b.place),
        plainText('\n\n### Einordnung\n\n'),
        cite(
          'Beide Beschlüsse sind vom 1. Dezember 2026 und gelten für denselben Zeitraum.',
          b.place,
        ),
      ]
    }
    const price = prices.find((claim) => claim.state !== 'überholt')
    if (!price) return null
    return [
      cite(
        `Der Standardpreis beträgt für ${year} **${price.value} Euro netto** pro Organisation und Monat.`,
        price.place,
      ),
      ...(conflict?.evidence ?? []).map((place) =>
        cite(' Eine spätere Klarstellung hebt den abweichenden Beschluss auf.', place),
      ),
    ]
  }
}

const citationsOf = (answer: AnswerView) => answer.segments.flatMap((segment) => segment.citations)

const overlaps = (citation: CitationView, { place }: ClaimView) =>
  citation.documentTextId === place.documentTextId &&
  citation.start < place.end &&
  citation.end > place.start

const citationOf = (place: PlaceView): CitationView => ({
  id: randomUUID(),
  title: place.title,
  kind: place.kind,
  documentTextId: place.documentTextId,
  start: place.start,
  end: place.end,
  quoted: place.quoted,
  page: place.page,
})

const plain = ({ about: _about, key: _key, ...claim }: Known): ClaimView => claim

const plainConflict = (conflict: ConflictView): ConflictView => ({
  ...conflict,
  claims: [plain(conflict.claims[0] as Known), plain(conflict.claims[1] as Known)],
})

const snapshot = (claim: ClaimView): ClaimSnapshot => ({
  id: claim.id,
  subject: claim.subject,
  attribute: claim.attribute,
  value: claim.value,
  unit: claim.unit,
  basis: claim.basis,
  scope: claim.scope,
  period: claim.period,
  title: claim.place.title,
  quoted: claim.place.quoted,
})
