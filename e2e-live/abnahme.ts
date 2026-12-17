/**
 * Abnahme gegen den echten Server mit dem echten Sprachmodell, in Handy-Breite (390 × 844).
 *
 *   --phase vorher    legt ein Notebook an, lädt zwei PDFs, fragt, folgt dem Beleg, lädt neu.
 *   --phase nachher   nach einem Neustart des Servers: alles muss noch da sein, mit gleichem Text.
 *
 * Aufruf: E2E_BASE_URL=http://127.0.0.1:4190 E2E_USER=… E2E_PASSWORD=… pnpm abnahme:live --phase vorher
 * Jede Prüfung ist weich: Sie wird mit dem beobachteten Wert festgehalten, der Lauf geht weiter.
 * Ergebnis: docs/evaluation/abnahme/{vorher,nachher}.json und die Bilder daneben.
 * Startet weder Server noch Modell. Das Passwort wird nie ausgegeben.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { chromium, expect, type Locator, type Page } from '@playwright/test'
import { CHAT_URL, createNotebook, login, menu, question, sources } from '../e2e/app.ts'
import type { AnswerView } from '../src/shared/api.ts'

const OUT = join(import.meta.dirname, '..', 'docs', 'evaluation', 'abnahme')
const FILES = process.env.ABNAHME_FILES || '/tmp/abnahme-files'
const GOOD = '02_Preisrichtlinie_v1.0.pdf'
const BROKEN = 'Kaputt.pdf'
/** Die Liste zeigt den Titel aus dem Dokument, nicht den Dateinamen. */
const GOOD_TITLE = 'Preisrichtlinie v1.0'
const ANSWER_MS = 180_000
const UPLOAD_MS = 120_000
const Q1 = 'Was kostet der Enterprise-Tarif im Monat?'
const Q2 = 'Und ab wann gilt das?'
const Q3 = 'Wie heißt der Hund des Geschäftsführers?'

function usage(message: string): never {
  console.error(message)
  console.error(
    'Aufruf: E2E_BASE_URL=http://127.0.0.1:4190 E2E_USER=… E2E_PASSWORD=… pnpm abnahme:live --phase vorher|nachher',
  )
  process.exit(2)
}

function phaseArg(): 'vorher' | 'nachher' {
  try {
    const { values } = parseArgs({ options: { phase: { type: 'string' } } })
    if (values.phase === 'vorher' || values.phase === 'nachher') return values.phase
  } catch (error) {
    usage((error as Error).message)
  }
  return usage('--phase muss vorher oder nachher sein.')
}

const phase = phaseArg()
const password = process.env.E2E_PASSWORD
if (!process.env.E2E_BASE_URL || !process.env.E2E_USER || !password) {
  usage('E2E_BASE_URL, E2E_USER und E2E_PASSWORD müssen gesetzt sein.')
}
const baseUrl = new URL(process.env.E2E_BASE_URL).origin

/** Playwright schreibt Eingaben in seine Fehlermeldungen, auch das Passwort. */
const clean = (text: string) =>
  text
    .replaceAll(password, '[REDACTED]')
    .replaceAll(JSON.stringify(password).slice(1, -1), '[REDACTED]')
const say = (text: string) =>
  console.log(clean(`${new Date().toLocaleTimeString('de-DE')}  ${text}`))
const short = (text: string, length = 160) => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > length ? `${flat.slice(0, length)} …` : flat
}

interface Check {
  name: string
  pass: boolean
  observed: string
}
interface Turn {
  question: string
  text: string
  status: string
  citations: number
  /** Antwort wie die Oberfläche sie zeigt. */
  shown: string
}
interface State {
  phase: string
  startedAt: string
  baseUrl: string
  viewport: { width: number; height: number }
  notebook: { name: string; url: string } | null
  sources: string[]
  turns: Turn[]
  uploadErrors: Record<string, string>
  checks: Check[]
}

const state: State = {
  phase,
  startedAt: new Date().toISOString(),
  baseUrl,
  viewport: { width: 390, height: 844 },
  notebook: null,
  sources: [],
  turns: [],
  uploadErrors: {},
  checks: [],
}

/** Hält eine Prüfung fest. Wirft sie, ist das ein Fehlschlag mit der Meldung als Beobachtung. */
async function check(name: string, run: () => Promise<{ pass: boolean; observed: string }>) {
  let result: { pass: boolean; observed: string }
  try {
    result = await run()
  } catch (error) {
    result = { pass: false, observed: short(clean((error as Error).message), 300) }
  }
  state.checks.push({ name, ...result })
  say(`${result.pass ? 'OK     ' : 'FEHLER '} ${name}: ${short(result.observed, 200)}`)
}

let shotNumber = 0
async function shot(page: Page, step: string) {
  shotNumber += 1
  const file = `${String(shotNumber).padStart(2, '0')}-${phase}-${step}.png`
  try {
    await page.screenshot({ path: join(OUT, file) })
  } catch (error) {
    say(`Bild ${file} nicht möglich: ${short((error as Error).message, 100)}`)
  }
}

/** Kein Querlaufen: Nichts darf breiter sein als der Bildschirm. */
async function fits(page: Page, step: string) {
  await check(`Kein waagerechtes Überlaufen: ${step}`, async () => {
    const { scroll, inner } = await (page.evaluate(
      '({ scroll: document.scrollingElement.scrollWidth, inner: window.innerWidth })',
    ) as Promise<{ scroll: number; inner: number }>)
    return { pass: scroll <= inner, observed: `scrollWidth ${scroll}, innerWidth ${inner}` }
  })
}

/** Auf dem Handy liegen Quellen, Fragen und Beleg hinter einer Leiste unten. */
async function area(page: Page, name: 'Quellen' | 'Fragen' | 'Beleg' | 'Original') {
  await page
    .getByRole('navigation', { name: 'Bereiche' })
    .getByRole('button', { name: new RegExp(`^${name}`) })
    .click()
}

/** Fertige Antwort zur Frage. Die vorläufige Anzeige beim Erzeugen trägt dieselbe Überschrift. */
const article = (page: Page, text: string) =>
  page
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: text, exact: true }) })
    .filter({ hasNot: page.locator('[data-busy]') })

function chatId(page: Page): string {
  const id = new URL(page.url()).pathname.match(/\/c\/([^/]+)$/)?.[1]
  if (!id) throw new Error(`keine Chat-Kennung in ${page.url()}`)
  return id
}

async function answersOf(page: Page): Promise<AnswerView[]> {
  const response = await page.request.get(`/api/chats/${chatId(page)}/answers`)
  if (!response.ok()) throw new Error(`GET answers: HTTP ${response.status()}`)
  return (await response.json()) as AnswerView[]
}

const FINAL = ['fertig', 'unvollstaendig']

/** Fragt und wartet auf das Ende der Antwort, bis zu drei Minuten. */
async function ask(page: Page, text: string): Promise<Turn> {
  await area(page, 'Fragen')
  const known = new Set((await answersOf(page)).map(({ id }) => id))
  await question(page).fill(text)
  await page.locator('form.composer').getByRole('button', { name: 'Fragen', exact: true }).click()
  const since = Date.now()
  let answer: AnswerView | undefined
  let progress = since
  for (;;) {
    answer = (await answersOf(page)).find((a) => !known.has(a.id) && a.question === text)
    if (answer && FINAL.includes(answer.status)) break
    const refused = page.locator('form.composer').getByRole('alert')
    if ((await refused.count()) > 0)
      throw new Error(`Frage abgelehnt: ${await refused.innerText()}`)
    if (Date.now() - since > ANSWER_MS) {
      throw new Error(`keine fertige Antwort nach ${ANSWER_MS / 1000} s (Status ${answer?.status})`)
    }
    if (Date.now() - progress > 30_000) {
      progress = Date.now()
      say(`   warte auf Antwort, ${Math.round((Date.now() - since) / 1000)} s`)
    }
    await sleep(1500)
  }
  const box = article(page, text)
  await expect(box.locator('.answer-status[data-status]')).toHaveText(/^(Fertig|Unvollständig)/, {
    timeout: 30_000,
  })
  return turnOf(page, answer)
}

async function turnOf(page: Page, answer: AnswerView): Promise<Turn> {
  const box = article(page, answer.question)
  await box.scrollIntoViewIfNeeded()
  const links = box.getByRole('list', { name: 'Belege', exact: true }).getByRole('button')
  return {
    question: answer.question,
    text: answer.segments.map(({ text }) => text).join(''),
    status: answer.status,
    citations: await links.count(),
    shown: short(await box.innerText(), 2000),
  }
}

/** Öffnet den ersten Beleg: das Original muss aufgehen, die Markierung im Bild stehen. */
async function followCitation(page: Page, text: string, step: string) {
  await check(`Beleg öffnet das Original mit sichtbarer Markierung: ${step}`, async () => {
    await area(page, 'Fragen')
    const box = article(page, text)
    const links = box.getByRole('list', { name: 'Belege', exact: true }).getByRole('button')
    const count = await links.count()
    if (count === 0) return { pass: false, observed: 'kein Beleg in der Antwort' }
    await links.first().click()
    const mark = page.getByTestId('mark').first()
    await expect(mark).toBeVisible({ timeout: 30_000 })
    await expect(mark).toBeInViewport({ timeout: 10_000 })
    await sleep(700)
    await shot(page, `beleg-${step}`)
    const marked = short(await mark.innerText(), 120)
    return { pass: true, observed: `${count} Belege, Markierung „${marked}“` }
  })
  await fits(page, `Original (${step})`)
  await page
    .getByRole('button', { name: 'Schließen' })
    .click({ timeout: 5000 })
    .catch(() => undefined)
}

/** Titel der Quellen, wie die Liste sie zeigt. */
async function sourceTitles(page: Page): Promise<string[]> {
  await area(page, 'Quellen')
  const items: Locator = sources(page).locator('.source-list .version-title')
  return (await items.allInnerTexts()).map((title) => title.trim())
}

async function finish(): Promise<never> {
  mkdirSync(OUT, { recursive: true })
  const file = join(OUT, `${phase}.json`)
  writeFileSync(file, `${clean(JSON.stringify(state, null, 2))}\n`)
  const failed = state.checks.filter(({ pass }) => !pass)
  say(
    `${state.checks.length - failed.length} von ${state.checks.length} Prüfungen bestanden, ${file}`,
  )
  for (const { name, observed } of failed) say(`   ${name}: ${short(observed, 200)}`)
  process.exit(failed.length > 0 ? 1 : 0)
}

async function vorher(page: Page) {
  const name = `Abnahme ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`
  await login(page)
  await fits(page, 'Anmeldung')
  await createNotebook(page, name)
  state.notebook = { name, url: page.url() }
  await shot(page, 'notebook')
  await fits(page, 'neues Notebook')

  // PDF hochladen
  await area(page, 'Quellen')
  await page.getByTestId('upload').setInputFiles(join(FILES, GOOD))
  await check('PDF wird verarbeitet und durchsuchbar', async () => {
    const box = sources(page).getByRole('checkbox', { name: `${GOOD_TITLE} durchsuchen` })
    await expect(box).toBeChecked({ timeout: UPLOAD_MS })
    return { pass: true, observed: `${GOOD_TITLE} durchsuchbar und ausgewählt` }
  })
  await shot(page, 'quelle')
  await fits(page, 'Quellen mit PDF')

  // Frage mit Beleg
  let first: Turn | null = null
  await check('Antwort wird fertig', async () => {
    first = await ask(page, Q1)
    state.turns.push(first)
    return { pass: first.status === 'fertig', observed: `${first.status}: ${short(first.text)}` }
  })
  await shot(page, 'antwort')
  await fits(page, 'Antwort')
  await check('Antwort nennt den Preis 54', async () => ({
    pass: /54/.test(first?.text ?? ''),
    observed: short(first?.text ?? 'keine Antwort'),
  }))
  await check('Antwort hat mindestens einen Beleg', async () => ({
    pass: (first?.citations ?? 0) >= 1,
    observed: `${first?.citations ?? 0} Belege`,
  }))
  await followCitation(page, Q1, 'frage1')

  // Folgefrage
  await check('Folgefrage bezieht sich auf die vorige Antwort', async () => {
    const turn = await ask(page, Q2)
    state.turns.push(turn)
    await shot(page, 'folgefrage')
    return {
      pass: turn.status === 'fertig' && /2026|Januar|Leistungsbeginn|1\./.test(turn.text),
      observed: `${turn.status}, ${turn.citations} Belege: ${short(turn.text)}`,
    }
  })
  await fits(page, 'Folgefrage')

  // Kaputte Datei
  await area(page, 'Quellen')
  await page.getByTestId('upload').setInputFiles(join(FILES, BROKEN))
  await check('Kaputte PDF zeigt eine verständliche Fehlermeldung', async () => {
    const list = sources(page)
    const since = Date.now()
    let texts: string[] = []
    while (Date.now() - since < UPLOAD_MS) {
      texts = (await list.locator('.error-text').allInnerTexts()).map((t) => t.trim())
      if (texts.length > 0) break
      await sleep(1000)
    }
    state.uploadErrors[BROKEN] = texts.join(' | ')
    return { pass: texts.length > 0, observed: texts.join(' | ') || 'keine Fehlermeldung' }
  })
  await shot(page, 'kaputt')
  await fits(page, 'Fehlermeldung zur kaputten PDF')

  // Frage ohne Antwort in den Quellen
  await check('Unbelegte Frage wird nicht erfunden beantwortet', async () => {
    const turn = await ask(page, Q3)
    state.turns.push(turn)
    await shot(page, 'ohne-treffer')
    return {
      pass: turn.citations === 0 && !/hei(ß|ss)t\s+\w+/.test(turn.text.replace(/Hund/g, '')),
      observed: `${turn.status}, ${turn.citations} Belege: ${short(turn.text)}`,
    }
  })
  await fits(page, 'Frage ohne Treffer')

  state.sources = await sourceTitles(page)
  await check('Quellenliste nennt die PDF', async () => ({
    pass: state.sources.includes(GOOD_TITLE),
    observed: state.sources.join(' | '),
  }))

  // Neu laden
  await page.reload()
  await check('Nach dem Neuladen sind Notebook, Chat und Antworten da', async () => {
    await expect(menu(page)).toHaveText(`Notebook: ${name}`, { timeout: 30_000 })
    await expect(page).toHaveURL(CHAT_URL)
    const missing: string[] = []
    for (const turn of state.turns) {
      await area(page, 'Fragen')
      const box = article(page, turn.question)
      if ((await box.count()) === 0) missing.push(turn.question)
      else if (short(await box.innerText(), 2000) !== turn.shown) {
        missing.push(`${turn.question} (Text anders)`)
      }
    }
    const titles = await sourceTitles(page)
    const lost = state.sources.filter((title) => !titles.includes(title))
    if (lost.length > 0) missing.push(`Quellen ${lost.join(', ')}`)
    return {
      pass: missing.length === 0,
      observed:
        missing.length === 0
          ? `${state.turns.length} Antworten, ${titles.length} Quellen`
          : `fehlt: ${missing.join('; ')}`,
    }
  })
  await area(page, 'Fragen')
  await shot(page, 'nach-neuladen')
  await fits(page, 'nach dem Neuladen')
}

async function nachher(page: Page) {
  const before = JSON.parse(readFileSync(join(OUT, 'vorher.json'), 'utf8')) as State
  if (!before.notebook) usage('vorher.json enthält kein Notebook.')
  await login(page)
  await fits(page, 'Anmeldung')
  state.notebook = before.notebook
  await check('Notebook öffnet sich', async () => {
    await page.goto(before.notebook?.url ?? '/')
    await expect(menu(page)).toHaveText(`Notebook: ${before.notebook?.name}`, { timeout: 30_000 })
    return { pass: true, observed: before.notebook?.name ?? '' }
  })
  await shot(page, 'notebook')
  await fits(page, 'Notebook')

  await check('Beide Quellen sind noch da', async () => {
    const titles = await sourceTitles(page)
    state.sources = titles
    const lost = before.sources.filter((title) => !titles.includes(title))
    return {
      pass: lost.length === 0 && titles.includes(GOOD_TITLE),
      observed: `jetzt: ${titles.join(' | ')}; vorher: ${before.sources.join(' | ')}`,
    }
  })
  await shot(page, 'quellen')
  await fits(page, 'Quellen')

  await area(page, 'Fragen')
  for (const old of before.turns) {
    await check(`Antwort noch da, gleicher Text: ${short(old.question, 50)}`, async () => {
      const box = article(page, old.question)
      await expect(box).toHaveCount(1, { timeout: 30_000 })
      await expect(box.locator('.answer-status[data-status]')).toHaveText(/^(Fertig|Unvollständig)/)
      const answer = (await answersOf(page)).find((a) => a.question === old.question)
      if (!answer) return { pass: false, observed: 'Antwort fehlt im Server' }
      const turn = await turnOf(page, answer)
      state.turns.push(turn)
      const same = turn.text === old.text && turn.citations === old.citations
      return {
        pass: same && turn.shown === old.shown,
        observed: same
          ? `unverändert, ${turn.citations} Belege`
          : `vorher: ${short(old.text, 80)}; jetzt: ${short(turn.text, 80)}`,
      }
    })
  }
  await shot(page, 'antworten')
  await fits(page, 'Chat')
  const cited = before.turns.find(({ citations }) => citations > 0)
  if (cited) await followCitation(page, cited.question, 'nach-neustart')
  await area(page, 'Fragen')
  await shot(page, 'ende')
}

if (!existsSync(join(FILES, GOOD)) && phase === 'vorher') usage(`${join(FILES, GOOD)} fehlt.`)
mkdirSync(OUT, { recursive: true })
const browser = await chromium.launch()
try {
  const context = await browser.newContext({
    baseURL: baseUrl,
    locale: 'de-DE',
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })
  const page = await context.newPage()
  page.setDefaultTimeout(30_000)
  page.on('pageerror', (error) => say(`Fehler in der Oberfläche: ${error.message}`))
  try {
    await (phase === 'vorher' ? vorher(page) : nachher(page))
  } catch (error) {
    state.checks.push({
      name: 'Lauf abgebrochen',
      pass: false,
      observed: short(clean((error as Error).message), 300),
    })
    await shot(page, 'abbruch')
  }
} finally {
  await browser.close()
}
await finish()
