/**
 * Spielt demo/novara/suite.json in der echten App durch und hält Soll und Ist fest.
 * Aufruf und Einstellungen: docs/user/novara.md. Startet weder Server noch Modell.
 */
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs, stripVTControlCharacters } from 'node:util'
import { type BrowserContext, chromium, expect, type Locator, type Page } from '@playwright/test'
import {
  createNotebook,
  login,
  menu,
  openConflicts,
  question as questionField,
  sourceItem,
  sources,
  switchTo,
} from '../e2e/app.ts'
import { loadNovara, NOVARA_DIR } from '../evals/novara.ts'
import type {
  AnswerView,
  ChatView,
  DocumentTextView,
  NotebookView,
  VersionView,
} from '../src/shared/api.ts'
import type { ConflictView, KnowledgeDiffView, KnowledgeView } from '../src/shared/knowledge.ts'
import { isOpen, isReconciled, isRunning, runOf } from '../web/src/lib/knowledge.ts'
import { versionTitle } from '../web/src/lib/title.ts'
import {
  answerChecks,
  answerText,
  type Check,
  citationsOf,
  conflictChecks,
  conflictText,
  diffCheck,
  documentIndex,
  documentNumber,
  matchConflicts,
  type Question,
  type Step,
} from './checks.ts'
import { type Entry, Recorder } from './report.ts'

const DECISION = 'manual-decision'
const POLL_MS = 3000
const PROGRESS_MS = 30_000
/** So lange darf die Oberfläche hinter dem Server herhinken. */
const UI_MS = 20_000

const suite = loadNovara()
const stepIds = [...suite.steps.map((step) => step.id), DECISION]

function usage(message: string): never {
  console.error(message)
  console.error(
    'Aufruf: E2E_BASE_URL=http://127.0.0.1:4173 E2E_USER=… E2E_PASSWORD=… pnpm novara:live [--from <Schritt>]',
  )
  console.error(`Schritte: ${stepIds.join(', ')}`)
  process.exit(2)
}

function minutes(name: string, fallback: number): number {
  const value = Number(process.env[name] || fallback)
  if (!(value > 0)) usage(`${name} muss eine Zahl über 0 sein.`)
  return value * 60_000
}

function options(): { from: string | null } {
  try {
    const { values } = parseArgs({ options: { from: { type: 'string' } } })
    return { from: values.from ?? null }
  } catch (error) {
    return usage((error as Error).message)
  }
}
const { from } = options()
if (from !== null && !stepIds.includes(from)) usage(`Den Schritt ${from} gibt es nicht.`)
const password = process.env.E2E_PASSWORD
if (!process.env.E2E_BASE_URL || !process.env.E2E_USER || !password) {
  usage('E2E_BASE_URL, E2E_USER und E2E_PASSWORD müssen gesetzt sein.')
}
const baseUrl = new URL(process.env.E2E_BASE_URL).origin
const notebookName = process.env.NOVARA_NOTEBOOK || 'Novara'
const stepTimeout = minutes('NOVARA_STEP_MINUTES', 120)
const answerTimeout = minutes('NOVARA_ANSWER_MINUTES', 10)
const startedAt = new Date().toISOString()
const outDir =
  process.env.NOVARA_OUT || join('/tmp/novara-live', startedAt.slice(0, 19).replaceAll(':', '-'))

/** Playwright schreibt Eingaben in seine Fehlermeldungen, auch das Passwort. */
const clean = (text: string) =>
  text
    .replaceAll(password, '[REDACTED]')
    .replaceAll(JSON.stringify(password).slice(1, -1), '[REDACTED]')
const say = (text: string) =>
  console.log(clean(`${new Date().toLocaleTimeString('de-DE')}  ${text}`))

/** Der Lauf kann nicht weitergehen. Alles andere ist eine Abweichung und wird nur festgehalten. */
class Abort extends Error {}

const recorder = new Recorder(outDir, stepIds, clean)
if (from === null && !recorder.isEmpty) usage(`In ${outDir} liegt schon ein Lauf.`)

type Timed = Omit<Entry, 'type' | 'at' | 'seconds'> & { since: number }
function record({ since, ...entry }: Timed): void {
  const seconds = Math.round((performance.now() - since) / 100) / 10
  recorder.add({ type: 'entry', at: new Date().toISOString(), seconds, ...entry })
  const failed = entry.checks.filter((check) => !check.pass)
  say(
    `${entry.step}, ${entry.title}: ${failed.length === 0 ? 'wie erwartet' : `${failed.length} Abweichungen`}`,
  )
  for (const { name, expected, actual } of failed) say(`   ${name}: ${actual} (Soll: ${expected})`)
}

/** Nur der Anfang, ohne Farben: Darunter steht Playwrights Protokoll. */
const shortMessage = (error: unknown) =>
  stripVTControlCharacters((error as Error).message)
    .split('\n')
    .slice(0, 4)
    .join(' ')

async function attempt(action: () => Promise<unknown>): Promise<string | null> {
  try {
    await action()
    return null
  } catch (error) {
    return shortMessage(error)
  }
}

/** Was nur die Oberfläche zeigen kann, als Zeile im Bericht. */
async function uiCheck(
  name: string,
  expected: string,
  action: () => Promise<unknown>,
): Promise<Check> {
  const problem = await attempt(action)
  return { name, expected, actual: problem ?? 'as expected', pass: problem === null }
}

class Driver {
  readonly page: Page
  readonly #context: BrowserContext
  #notebookId = ''

  constructor(page: Page, context: BrowserContext) {
    this.page = page
    this.#context = context
  }

  async #get<T>(path: string): Promise<T> {
    let problem = ''
    for (let tries = 0; tries < 5; tries++) {
      if (tries > 0) await sleep(POLL_MS)
      try {
        const response = await this.#context.request.get(`/api${path}`)
        if (response.ok()) return (await response.json()) as T
        problem = `HTTP ${response.status()}`
      } catch (error) {
        problem = (error as Error).message.split('\n')[0] ?? ''
      }
    }
    throw new Abort(`GET ${path}: ${problem}`)
  }

  notebook = () => this.#get<NotebookView>(`/notebooks/${this.#notebookId}`)
  knowledge = () => this.#get<KnowledgeView>(`/notebooks/${this.#notebookId}/knowledge`)

  async open(): Promise<void> {
    await login(this.page)
    const known = (await this.#get<NotebookView[]>('/notebooks')).some(
      ({ name }) => name === notebookName,
    )
    if (from === null) {
      if (known)
        throw new Abort(
          `Das Notebook „${notebookName}“ gibt es schon. Mit leerem ANCS_DATA_DIR beginnen, mit --from fortsetzen oder NOVARA_NOTEBOOK setzen.`,
        )
      await createNotebook(this.page, notebookName)
    } else {
      if (!known) throw new Abort(`Das Notebook „${notebookName}“ fehlt, --from setzt es voraus.`)
      if ((await menu(this.page).textContent()) !== `Notebook: ${notebookName}`)
        await switchTo(this.page, notebookName)
    }
    const notebooks = await this.#get<NotebookView[]>('/notebooks')
    this.#notebookId = notebooks.find(({ name }) => name === notebookName)?.id ?? ''
    const { available } = await this.knowledge()
    if (!available) throw new Abort('Der Server hat kein Modell zum Erschließen (ANCS_DEV_MODEL).')
  }

  async answers(): Promise<AnswerView[]> {
    const chats = await this.#get<ChatView[]>(`/notebooks/${this.#notebookId}/chats`)
    const all = await Promise.all(
      chats.map(({ id }) => this.#get<AnswerView[]>(`/chats/${id}/answers`)),
    )
    return all.flat()
  }

  /** Neueste Antwort auf eine Frage der Suite. */
  async answerTo(questionId: string): Promise<AnswerView | undefined> {
    const asked = suite.steps.flatMap((s) => s.questions).find(({ id }) => id === questionId)
    return (await this.answers()).findLast((answer) => answer.question === asked?.question)
  }

  async shot(step: string, name: string): Promise<string> {
    const file = `${step}-${name}.png`
    await this.page.screenshot({ path: join(outDir, file) })
    return file
  }

  /** Aus jeder Ansicht zurück zur Unterhaltung. */
  async toChat(): Promise<void> {
    const back = this.page.getByRole('button', { name: 'Zurück', exact: true })
    const chat = this.page.getByRole('button', { name: 'Zur Unterhaltung' })
    const field = questionField(this.page)
    for (let i = 0; i < 5; i++) {
      // Nach dem Laden ist noch keine Ansicht da. Die Unterhaltung bleibt verdeckt im Dokument.
      await field.or(chat).or(back).filter({ visible: true }).first().waitFor()
      if (await field.isVisible()) return
      await chat.or(back).first().click()
    }
    await expect(field).toBeVisible()
  }

  article = (answer: AnswerView): Locator => this.page.locator(`[id="antwort-${answer.id}"]`)

  /** Zeile einer Fassung. Frühere Fassungen stehen hinter einer Schaltfläche. */
  async row(version: VersionView): Promise<Locator> {
    const { sources: all } = await this.notebook()
    const newest = all.find((s) => s.versions.some((v) => v.id === version.id))?.versions[0]
    if (!newest) throw new Abort(`Die Fassung ${version.fileName} fehlt im Notebook.`)
    const item = sourceItem(this.page, versionTitle(newest)).first()
    if (newest.id !== version.id) {
      const older = item.getByRole('button', { name: /frühere Fassung/ }).first()
      if ((await older.getAttribute('aria-expanded')) !== 'true') await older.click()
    }
    const label = newest.id === version.id ? versionTitle(version) : version.fileName
    return item.locator('.version').filter({
      has: this.page.getByRole('checkbox', { name: `${label} durchsuchen`, exact: true }),
    })
  }

  /** Hat die Quelle nur eine Fassung, steht der Knopf bei ihren Aktionen, sonst in der Zeile. */
  async openDiff(version: VersionView): Promise<void> {
    const { sources: all } = await this.notebook()
    const single = all.some((s) => s.versions.length === 1 && s.versions[0]?.id === version.id)
    if (single) {
      await sources(this.page)
        .getByRole('button', { name: `Aktionen für ${versionTitle(version)}`, exact: true })
        .click()
    }
    const place = single
      ? sourceItem(this.page, versionTitle(version)).first()
      : await this.row(version)
    await place.getByRole('button', { name: 'Änderungen am Wissen' }).click()
  }

  /** Konflikte einer Antwort. Mehrere geklärte stehen hinter einer Zeile und werden aufgeklappt. */
  async cards(answer: AnswerView): Promise<Locator> {
    const article = this.article(answer)
    const toggle = article.locator('.settled-toggle[aria-expanded="false"]')
    if ((await toggle.count()) > 0) await toggle.click()
    return article.locator('.conflict, .conflict-line')
  }

  async versionOf(document: string): Promise<VersionView | undefined> {
    const { sources: all } = await this.notebook()
    return all.flatMap((s) => s.versions).find((v) => documentNumber(v.fileName) === document)
  }

  /** Führt die Aktion des Schritts aus, so wie ein Nutzer es täte. */
  async act({ type, documents, ...rest }: Step['action'], notes: string[]): Promise<void> {
    if (type === 'abwählen' || type === 'anwählen') {
      for (const document of documents) await this.select(document, type === 'anwählen')
      return
    }
    const present = await Promise.all(documents.map((document) => this.versionOf(document)))
    // Nur beim Fortsetzen: Was vor dem Abbruch schon oben war, kommt nicht ein zweites Mal.
    const missing = documents.filter((_, i) => !present[i])
    if (missing.length < documents.length)
      notes.push(`${documents.length - missing.length} documents were already in the notebook`)
    if (missing.length === 0) return
    const paths = missing.map((document) => join(NOVARA_DIR, suite.documents[document] ?? ''))
    if ('of' in rest) {
      const target = await this.versionOf(rest.of)
      if (!target) throw new Abort(`Dokument ${rest.of} fehlt im Notebook.`)
      const { sources: all } = await this.notebook()
      const newest = all.find((s) => s.versions.some((v) => v.id === target.id))?.versions[0]
      const title = versionTitle(newest ?? target)
      await sources(this.page)
        .getByRole('button', { name: `Aktionen für ${title}`, exact: true })
        .click()
      const chooser = this.page.waitForEvent('filechooser')
      await sources(this.page).getByRole('button', { name: 'Neue Fassung hochladen' }).click()
      await (await chooser).setFiles(paths)
    } else await this.page.getByTestId('upload').setInputFiles(paths)
    await this.#arrived(missing, notes)
  }

  async select(document: string, selected: boolean): Promise<void> {
    const version = await this.versionOf(document)
    if (!version) throw new Abort(`Dokument ${document} fehlt im Notebook.`)
    await (await this.row(version)).getByRole('checkbox').setChecked(selected)
    await expect.poll(async () => (await this.versionOf(document))?.selected).toBe(selected)
  }

  async #arrived(documents: string[], notes: string[]): Promise<void> {
    const failed = this.page.locator('.uploads li[data-failed="true"]')
    const until = performance.now() + 2 * 60_000
    let retried = false
    for (;;) {
      const there = await Promise.all(documents.map((document) => this.versionOf(document)))
      if (there.every(Boolean)) return
      const problem = (await failed.count()) > 0 ? await failed.first().innerText() : null
      const again = failed.getByRole('button', { name: 'Erneut versuchen' })
      if (problem && !retried && (await again.count()) > 0) {
        retried = true
        notes.push(`upload failed, retried: ${problem}`)
        for (const button of await again.all()) await button.click()
      } else if (problem) throw new Abort(`Hochladen gescheitert: ${problem}`)
      if (performance.now() > until) throw new Abort('Die Dateien kamen nicht auf dem Server an.')
      await sleep(500)
    }
  }

  /** Wartet, bis Import, Erschließen und Abgleichen überall fertig sind. Gescheitertes einmal wiederholen. */
  async settle(step: string, notes: string[]): Promise<Check> {
    const since = performance.now()
    const retried = new Set<string>()
    const failures: string[] = []
    let shown = since
    let calm = 0
    for (;;) {
      const [notebook, knowledge] = [await this.notebook(), await this.knowledge()]
      const versions = notebook.sources.flatMap((source) => source.versions)
      const open: string[] = []
      failures.length = 0
      for (const version of versions) {
        const { status, step: at, done, total, error } = version.import
        const run = runOf(knowledge, version.id)
        const number = documentNumber(version.fileName)
        const imported = status === 'durchsuchbar'
        if (status === 'fehler' || (imported && run?.status === 'fehler')) {
          const stage = imported ? `knowledge, ${run?.step}` : `import, ${at}`
          const text = `${number} failed (${stage}): ${(imported ? run?.error : error) ?? 'no reason given'}`
          const key = `${version.id} ${imported}`
          if (retried.has(key)) {
            failures.push(text)
            continue
          }
          retried.add(key)
          notes.push(`${text}. Retried in the UI.`)
          say(`${step}: ${text}`)
          const name = imported ? 'Erschließen wiederholen' : 'Erneut versuchen'
          const button = (await this.row(version)).getByRole('button', { name })
          const problem = await attempt(() => button.click({ timeout: UI_MS }))
          if (problem) notes.push(`${number}: no working retry button: ${problem}`)
          open.push(`${number} wird wiederholt`)
        } else if (!imported) open.push(`${number} ${at} ${done}/${total}`)
        else if (run && isRunning(run))
          open.push(
            run.status === 'wartet'
              ? `${number} wartet`
              : `${number} ${run.step} ${run.done}/${run.total}`,
          )
        else if (!isReconciled(run)) open.push(`${number} noch nicht abgeglichen`)
      }
      calm = open.length === 0 ? calm + 1 : 0
      if (calm === 2) break
      const now = performance.now()
      if (now - since > stepTimeout)
        throw new Abort(
          `Nicht fertig nach ${Math.round(stepTimeout / 60_000)} Minuten: ${open.join(', ')}`,
        )
      if (now - shown >= PROGRESS_MS) {
        shown = now
        say(`${step}: ${Math.round((now - since) / 1000)} s, offen: ${open.join(', ')}`)
      }
      await sleep(calm > 0 ? 500 : POLL_MS)
    }
    return {
      name: 'Import, extraction, comparison',
      expected: 'finished for every version',
      actual: failures.length === 0 ? 'finished' : `${failures.length} failed twice`,
      pass: failures.length === 0,
      details: [...failures],
    }
  }

  /** Vorschläge „neue Fassung“ sind hier immer falsch: Echte Fassungen lädt die Suite als solche hoch. */
  async declineSuggestions(notes: string[]): Promise<void> {
    for (const { suggestion, versions } of (await this.notebook()).sources) {
      const [newest] = versions
      if (!suggestion || !newest) continue
      notes.push(
        `app suggested ${documentNumber(newest.fileName)} as a new version of „${suggestion.title}“ (${suggestion.reason}), declined`,
      )
      await sourceItem(this.page, versionTitle(newest))
        .getByRole('button', { name: 'Eigene Quelle behalten' })
        .click()
    }
    await expect(this.page.getByRole('button', { name: 'Eigene Quelle behalten' })).toHaveCount(0)
  }

  /** Übersicht in der Oberfläche gegen den Stand des Servers. */
  async overview(step: string, conflicts: ConflictView[], shots: string[]): Promise<Check[]> {
    await this.toChat()
    const overview = await openConflicts(this.page)
    const open = conflicts.filter(isOpen).length
    const settled = conflicts.length - open
    const check = await uiCheck(
      'Conflict view in the UI',
      `${open} open, ${settled} settled, as on the server`,
      async () => {
        for (const [title, count] of [
          ['Offen', open],
          ['Geklärt', settled],
        ] as const) {
          const heading = overview.getByRole('heading', { name: new RegExp(`^${title}`) })
          if (count === 0) await expect(heading).toHaveCount(0, { timeout: UI_MS })
          else
            await expect(heading).toHaveText(new RegExp(`${title}\\s*${count}$`), {
              timeout: UI_MS,
            })
        }
      },
    )
    shots.push(await this.shot(step, 'conflicts'))
    return [check]
  }

  /** Öffnet einen Konflikt aus der Übersicht. Beide Listen folgen der Reihenfolge des Servers. */
  async inspect(conflict: ConflictView, conflicts: ConflictView[]): Promise<Locator> {
    const overview = this.page.getByRole('region', { name: 'Konflikte im Notebook' })
    const group = conflicts.filter((other) => isOpen(other) === isOpen(conflict))
    const name = isOpen(conflict) ? 'Konflikt untersuchen' : 'Ansehen'
    await overview
      .getByRole('button', { name, exact: true })
      .nth(group.findIndex(({ id }) => id === conflict.id))
      .click()
    const inspector = this.page.getByRole('region', { name: 'Konflikt untersuchen', exact: true })
    await expect(inspector).toBeVisible()
    return inspector
  }

  async checkState(step: Step, selected: string[]): Promise<void> {
    const since = performance.now()
    const shots: string[] = []
    const notes: string[] = []
    const [notebook, { conflicts }] = [await this.notebook(), await this.knowledge()]
    const index = documentIndex(notebook)
    const checks: Check[] = [
      {
        name: 'Selected documents',
        expected: selected.join(', '),
        actual: index.selected.join(', '),
        pass: selected.join() === index.selected.join(),
      },
      ...conflictChecks(conflicts, step.expect.conflicts, index),
      ...(await this.overview(step.id, conflicts, shots)),
    ]
    const main = matchConflicts(conflicts, step.expect.conflicts, index).pairs[0]?.found
    if (main) {
      const problem = await attempt(async () => {
        await this.inspect(main, conflicts)
        shots.push(await this.shot(step.id, 'conflict'))
      })
      if (problem) notes.push(`conflict could not be opened: ${problem}`)
    }
    await this.toChat()
    record({
      step: step.id,
      title: 'Conflicts',
      since,
      checks,
      notes,
      screenshots: shots,
      raw: conflicts,
    })

    if (step.expect.diff) await this.checkDiff(step, step.expect.diff)
    await this.checkOutdated(step)
  }

  async checkDiff(step: Step, expected: 'leer' | 'nicht leer'): Promise<void> {
    for (const document of step.action.documents) {
      const since = performance.now()
      const version = await this.versionOf(document)
      if (!version) throw new Abort(`Dokument ${document} fehlt im Notebook.`)
      const diff = await this.#get<KnowledgeDiffView>(`/versions/${version.id}/diff`)
      const index = documentIndex(await this.notebook())
      const empty = diff.entries.every(({ kind }) => kind === 'bestätigt')
      const unchanged = this.page.getByText('Am Wissen hat sich nichts geändert.')
      const ui = await uiCheck(
        `Diff view of ${document} in the UI`,
        `${empty ? 'empty' : 'shows changes'}, as on the server`,
        async () => {
          await this.openDiff(version)
          const pane = this.page.getByRole('region', { name: 'Änderungen am Wissen', exact: true })
          await expect(pane.getByRole('heading', { name: versionTitle(version) })).toBeVisible()
          if (empty) await expect(unchanged).toBeVisible({ timeout: UI_MS })
          else await expect(pane.locator('.diff-entry').first()).toBeVisible({ timeout: UI_MS })
        },
      )
      const screenshots = [await this.shot(step.id, `diff-${document}`)]
      const checks = [diffCheck(document, diff.entries, expected, index), ui]
      await this.toChat()
      record({
        step: step.id,
        title: 'Knowledge diff',
        since,
        checks,
        notes: [],
        screenshots,
        raw: diff,
      })
    }
  }

  /** Welche früheren Antworten sind als überholt gekennzeichnet, auf dem Server und im Verlauf? */
  async checkOutdated(step: Step): Promise<void> {
    const since = performance.now()
    const checks: Check[] = []
    const notes: string[] = []
    const screenshots: string[] = []
    const asked = suite.steps
      .slice(0, suite.steps.indexOf(step))
      .flatMap((earlier) => earlier.questions)
    if (asked.length === 0) return
    for (const { id } of asked) {
      const answer = await this.answerTo(id)
      const wanted = step.expect.outdated.includes(id)
      const marked = answer?.knowledge?.outdated === 'beleg'
      if (wanted)
        checks.push({
          name: `Earlier answer ${id}`,
          expected: 'marked as outdated',
          actual: !answer ? 'never answered' : marked ? 'marked as outdated' : 'not marked',
          pass: marked,
        })
      else if (marked) notes.push(`earlier answer ${id} is also marked as outdated`)
      if (!answer) continue
      const notice = this.article(answer).getByText('Diese Antwort ist überholt.')
      const ui = await uiCheck(
        `Earlier answer ${id} in the UI`,
        `${marked ? 'marked' : 'not marked'} as outdated, as on the server`,
        () => expect(notice).toHaveCount(marked ? 1 : 0, { timeout: UI_MS }),
      )
      if (wanted || !ui.pass) checks.push(ui)
      // Die Preisfrage zeigt in jedem Schritt, wie der Konflikt im Verlauf steht.
      const card = (await this.cards(answer)).first()
      const price = suite.steps[0]?.questions.find((q) => q.status === 'widerspruch')?.id
      if (wanted || (id === price && (await card.count()) > 0)) {
        await (wanted ? this.article(answer) : card).scrollIntoViewIfNeeded()
        screenshots.push(await this.shot(step.id, `earlier-${id}`))
      }
    }
    record({ step: step.id, title: 'Earlier answers', since, checks, notes, screenshots })
  }

  async ask(step: Step, question: Question): Promise<void> {
    const since = performance.now()
    const known = new Set((await this.answers()).map(({ id }) => id))
    await this.toChat()
    await questionField(this.page).fill(question.question)
    await this.page.getByRole('button', { name: 'Fragen', exact: true }).click()
    const refused = this.page.locator('form.composer').getByRole('alert')
    let answer: AnswerView | undefined
    let shown = since
    for (;;) {
      answer = (await this.answers()).find(
        (other) => !known.has(other.id) && other.question === question.question,
      )
      if (answer?.status === 'fertig' || answer?.status === 'unvollstaendig') break
      const problem = (await refused.count()) > 0 ? await refused.innerText() : null
      const now = performance.now()
      if (problem || now - since > answerTimeout) {
        const actual = problem ?? `no final answer after ${Math.round(answerTimeout / 60_000)} min`
        const check = { name: 'Answer', expected: 'final answer', actual, pass: false }
        const screenshots = [await this.shot(step.id, question.id)]
        const entry = { step: step.id, title: question.id, since, notes: [], screenshots }
        record({ ...entry, checks: [check], raw: answer })
        throw new Abort(`Frage ${question.id}: ${actual}`)
      }
      if (now - shown >= PROGRESS_MS) {
        shown = now
        say(`${step.id}: ${question.id}, ${Math.round((now - since) / 1000)} s`)
      }
      await sleep(1000)
    }

    const index = documentIndex(await this.notebook())
    const texts = new Map<string, string>()
    for (const { document } of question.evidence) {
      const version = texts.has(document) ? undefined : await this.versionOf(document)
      if (!version?.documentTextId) continue
      const { text } = await this.#get<DocumentTextView>(`/texts/${version.documentTextId}`)
      texts.set(document, text)
    }
    const checks = answerChecks(question, answer, step.expect.conflicts, index, texts)
    const notes: string[] = []
    const invalid = answer.segments.filter((segment) => segment.invalidCitation)
    for (const { text } of invalid) notes.push(`app marked a quote as invalid in: ${text}`)
    const bare = answer.segments.filter(
      (segment) => segment.citations.length === 0 && /\p{L}{3}/u.test(segment.text),
    )
    for (const { text } of bare) notes.push(`without evidence: ${text}`)
    const screenshots: string[] = []
    checks.push(await this.#checkShown(answer, question, step, screenshots))
    const evidence = await this.#openEvidence(answer, question, step, screenshots)
    if (evidence) checks.push(evidence)
    record({
      step: step.id,
      title: question.id,
      since,
      checks,
      notes,
      screenshots,
      answer: {
        question: question.question,
        text: answerText(answer),
        model: answer.model,
        citations: citationsOf(answer).map(
          (c) =>
            `${index.ofText(c.documentTextId)}${c.page === null ? '' : ` p. ${c.page}`}: „${c.quoted}“`,
        ),
        conflicts: (answer.knowledge?.conflicts ?? []).map((c) => conflictText(c, index)),
      },
      raw: answer,
    })
  }

  async #checkShown(
    answer: AnswerView,
    { id }: Question,
    step: Step,
    screenshots: string[],
  ): Promise<Check> {
    const article = this.article(answer)
    const count = answer.knowledge?.conflicts.length ?? 0
    const check = await uiCheck(
      'Answer in the UI',
      `final, ${count} conflicts shown, as on the server`,
      async () => {
        await expect(article).toBeVisible({ timeout: UI_MS })
        await expect(async () => {
          await expect(await this.cards(answer)).toHaveCount(count, { timeout: 1_000 })
        }).toPass({ timeout: UI_MS })
      },
    )
    const cards = await this.cards(answer)
    if (count > 0) await attempt(() => cards.first().scrollIntoViewIfNeeded({ timeout: UI_MS }))
    screenshots.push(await this.shot(step.id, id))
    return check
  }

  /** Klickt jeden Beleg an: Das Original muss aufgehen und die Stelle markiert sein. */
  async #openEvidence(
    answer: AnswerView,
    { id }: Question,
    step: Step,
    screenshots: string[],
  ): Promise<Check | null> {
    const links = this.article(answer)
      .getByRole('list', { name: 'Belege', exact: true })
      .getByRole('button')
    const count = await links.count()
    if (count === 0) return null
    const pane = this.page.locator('section.evidence')
    const failed: string[] = []
    for (let i = 0; i < count; i++) {
      const problem = await attempt(async () => {
        await links.nth(i).click({ timeout: UI_MS })
        await expect(links.nth(i)).toHaveAttribute('aria-current', 'true', { timeout: UI_MS })
        await expect(pane.locator('[data-thread-end]').first()).toBeVisible({ timeout: UI_MS })
        await expect(pane.getByRole('alert')).toHaveCount(0)
        // Erst nach dem Scrollen zur Stelle steht der Faden richtig.
        if (i === 0) await sleep(700)
      })
      if (problem) failed.push(`citation ${i + 1}: ${problem}`)
      if (i === 0 || problem) screenshots.push(await this.shot(step.id, `${id}-evidence-${i + 1}`))
    }
    await attempt(() => pane.getByRole('button', { name: 'Schließen' }).click({ timeout: UI_MS }))
    return {
      name: 'Evidence line',
      expected: `${count} citations open the original with the passage marked`,
      actual: `${count - failed.length} of ${count}`,
      pass: failed.length === 0,
      details: failed,
    }
  }

  /** Ohne 08 ist BR-041 gegen BR-042 offen: entscheiden, prüfen, widerrufen, 08 wieder anwählen. */
  async decide(): Promise<void> {
    const since = performance.now()
    const checks: Check[] = []
    const notes: string[] = []
    const screenshots: string[] = []
    const before = await this.knowledge()
    await this.select('08', false)
    try {
      checks.push(await this.settle(DECISION, notes))
      const { conflicts } = await this.knowledge()
      const index = documentIndex(await this.notebook())
      const wanted = { documents: ['03', '04'] as [string, string], status: 'offen' as const }
      const pair = matchConflicts(conflicts, [wanted], index).pairs[0]?.found
      const conflict = pair && isOpen(pair) ? pair : conflicts.find(isOpen)
      checks.push({
        name: 'Open conflict to decide',
        expected: '03 vs 04 open',
        actual: conflict ? conflictText(conflict, index) : 'no open conflict',
        pass: conflict !== undefined && conflict === pair,
      })
      checks.push(...(await this.overview(DECISION, conflicts, screenshots)))
      if (conflict) await this.#decideAndRevoke(conflict, conflicts, checks, screenshots)
    } finally {
      await this.toChat()
      await this.select('08', true)
      checks.push(await this.settle(DECISION, notes))
      const after = await this.knowledge()
      const state = ({ conflicts }: KnowledgeView) =>
        conflicts
          .map(({ id, status }) => `${id} ${status}`)
          .sort()
          .join('\n')
      const same = state(before) === state(after)
      checks.push({
        name: 'State restored',
        expected: 'conflicts as before',
        actual: same ? 'conflicts as before' : 'conflicts differ',
        pass: same,
      })
      const title = 'Decide and revoke'
      record({ step: DECISION, title, since, checks, notes, screenshots, raw: after.decisions })
    }
  }

  async #decideAndRevoke(
    conflict: ConflictView,
    conflicts: ConflictView[],
    checks: Check[],
    screenshots: string[],
  ): Promise<void> {
    const inspector = await this.inspect(conflict, conflicts)
    // Vorrang für BR-042, sonst für die erste Angabe. Das Formular folgt der Reihenfolge des Servers.
    const index = documentIndex(await this.notebook())
    const chosen = Math.max(
      0,
      conflict.claims.findIndex((claim) => index.ofVersion(claim.place.versionId) === '04'),
    )
    const current = async () =>
      (await this.knowledge()).conflicts.find(({ id }) => id === conflict.id)
    const decided = await uiCheck('Decide', 'shown as decided', async () => {
      await inspector.getByRole('radio').nth(chosen).check()
      await inspector
        .getByRole('textbox', { name: 'Begründung' })
        .fill('Testentscheidung, novara:live')
      await inspector.getByRole('button', { name: 'Entscheidung festhalten' }).click()
      await expect(inspector).toContainText('Von dir entschieden: Vorrang', { timeout: UI_MS })
      expect((await current())?.status).toBe('entschieden')
      expect((await current())?.preferredId).toBe(conflict.claims[chosen]?.id)
    })
    checks.push(decided)
    screenshots.push(await this.shot(DECISION, 'decided'))
    if (!(await current())?.decisionId) return
    const revoked = await uiCheck(
      'Revoke',
      `${conflict.status === 'offen' ? 'open' : 'to be clarified'} again`,
      async () => {
        await inspector.getByRole('button', { name: 'Widerrufen' }).click()
        await inspector.getByRole('button', { name: 'Entscheidung widerrufen' }).click()
        const save = inspector.getByRole('button', { name: 'Entscheidung festhalten' })
        await expect(save).toBeVisible({ timeout: UI_MS })
        expect((await current())?.status).toBe(conflict.status)
      },
    )
    checks.push(revoked)
    screenshots.push(await this.shot(DECISION, 'revoked'))
  }
}

/** Welche Dokumente nach dem Schritt angehakt sind: Eine neue Fassung löst die alten ihrer Quelle ab. */
function selectionAfter(steps: readonly Step[]): string[] {
  const selected = new Set<string>()
  const families = new Map<string, Set<string>>()
  for (const { action } of steps) {
    for (const document of action.documents) {
      if (action.type === 'neue Fassung') {
        const family = families.get(action.of) ?? new Set([action.of])
        for (const older of family) selected.delete(older)
        families.set(action.of, family.add(document))
      }
      if (action.type === 'abwählen') selected.delete(document)
      else selected.add(document)
    }
  }
  return [...selected].sort()
}

async function run(driver: Driver): Promise<void> {
  await driver.open()
  const first = from === null ? 0 : stepIds.indexOf(from)
  for (const [i, step] of suite.steps.entries()) {
    if (i < first) continue
    say(`Schritt ${i + 1} von ${suite.steps.length}: ${step.id}`)
    const since = performance.now()
    const notes: string[] = []
    await driver.toChat()
    await driver.act(step.action, notes)
    const finished = await driver.settle(step.id, notes)
    await driver.declineSuggestions(notes)
    const { runs } = await driver.knowledge()
    const title = `${step.action.type === 'abwählen' ? 'Deselect' : step.action.type === 'anwählen' ? 'Select' : 'Upload'} ${step.action.documents.join(', ')}${step.action.type === 'neue Fassung' ? ` as new version of ${step.action.of}` : ''}`
    record({ step: step.id, title, since, checks: [finished], notes, screenshots: [], raw: runs })
    await driver.checkState(step, selectionAfter(suite.steps.slice(0, i + 1)))
    for (const question of step.questions) await driver.ask(step, question)
  }
  say('Entscheidung von Hand')
  await driver.decide()
}

const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
  cwd: import.meta.dirname,
  encoding: 'utf8',
}).trim()
recorder.add({ type: 'run', at: startedAt, commit, baseUrl, notebook: notebookName, from })
say(`Bericht: ${join(outDir, 'report.md')}`)

const browser = await chromium.launch()
let aborted: string | null = null
try {
  const context = await browser.newContext({
    baseURL: baseUrl,
    locale: 'de-DE',
    viewport: { width: 1440, height: 900 },
  })
  const page = await context.newPage()
  page.setDefaultTimeout(30_000)
  page.on('pageerror', (error) => say(`Fehler in der Oberfläche: ${error.message}`))
  try {
    await run(new Driver(page, context))
  } catch (error) {
    aborted = shortMessage(error)
    await attempt(() => page.screenshot({ path: join(outDir, 'abort.png') }))
  }
} finally {
  await browser.close()
  recorder.add({ type: 'end', at: new Date().toISOString(), aborted })
}
say(`${recorder.deviations} Abweichungen, Bericht: ${join(outDir, 'report.md')}`)
if (aborted) {
  say(`Abgebrochen: ${aborted}`)
  say(`Fortsetzen: NOVARA_OUT=${outDir} pnpm novara:live --from <Schritt>`)
}
process.exitCode = aborted ? 2 : recorder.deviations > 0 ? 1 : 0
