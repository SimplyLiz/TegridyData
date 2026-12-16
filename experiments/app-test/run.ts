/**
 * App-Test mit Novara 03, 04 und 08 über die echte API der App. Plan und Erwartung:
 * docs/checks/2026-12-16-app-test-03-04-08.md. `laden` ist kostenlos, `auswerten` kostet Geld.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { loadNovara, NOVARA_DIR } from '../../evals/novara.ts'
import type { NotebookView } from '../../src/shared/api.ts'
import type { KnowledgeView } from '../../src/shared/knowledge.ts'

const NAME = 'App-Test 03 04 08'
const DOCUMENTS = ['03', '04', '08']
const {
  E2E_BASE_URL: base,
  E2E_USER: name,
  E2E_PASSWORD: password,
  APP_TEST_OUT: out,
} = process.env
const [command, ...numbers] = process.argv.slice(2)
if (!base || !name || !password || !out || !['laden', 'auswerten'].includes(command ?? '')) {
  throw new Error(
    'Aufruf: E2E_BASE_URL, E2E_USER, E2E_PASSWORD, APP_TEST_OUT, dann laden | auswerten 03 04 …',
  )
}
mkdirSync(out, { recursive: true })

let cookie = ''
async function call<T>(path: string, body?: FormData | object): Promise<T> {
  const response = await fetch(`${base}/api${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      origin: new URL(base ?? '').origin,
      cookie,
      ...(body && !(body instanceof FormData) && { 'content-type': 'application/json' }),
    },
    ...(body && { body: body instanceof FormData ? body : JSON.stringify(body) }),
  })
  cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`)
  return (await response.json()) as T
}

async function until<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  for (;;) {
    const value = await read()
    if (done(value)) return value
    await setTimeout(1000)
  }
}

await call('/login', { name, password })
const suite = loadNovara()
const fileOf = (number: string) => suite.documents[number] ?? ''
let notebook = (await call<NotebookView[]>('/notebooks')).find(({ name }) => name === NAME)

if (command === 'laden') {
  if (notebook) throw new Error('Das Notebook gibt es schon. Mit leerem ANCS_DATA_DIR beginnen.')
  const { id } = await call<NotebookView>('/notebooks', { name: NAME })
  for (const number of DOCUMENTS) {
    const form = new FormData()
    const path = fileOf(number)
    form.set('file', new File([readFileSync(join(NOVARA_DIR, path))], basename(path)))
    await call(`/notebooks/${id}/sources`, form)
  }
  const { runs } = await until(
    () => call<KnowledgeView>(`/notebooks/${id}/knowledge`),
    ({ runs }) => runs.length === DOCUMENTS.length,
  )
  for (const run of runs) console.log(run.status, run.error)
} else {
  if (!notebook) throw new Error('Zuerst laden.')
  const { id } = notebook
  for (const number of numbers) {
    notebook = await call<NotebookView>(`/notebooks/${id}`)
    const version = notebook.sources
      .flatMap(({ versions }) => versions)
      .find(({ fileName }) => fileName === basename(fileOf(number)))
    if (!version) throw new Error(`Dokument ${number} fehlt`)
    await call(`/versions/${version.id}/knowledge/retry`, {})
    const view = await until(
      () => call<KnowledgeView>(`/notebooks/${id}/knowledge`),
      ({ runs }) =>
        runs.some((r) => r.versionId === version.id && ['fertig', 'fehler'].includes(r.status)),
    )
    writeFileSync(join(out, `nach-${number}.json`), JSON.stringify(view, null, 2))
    const run = view.runs.find(({ versionId }) => versionId === version.id)
    console.log(`${number}: ${run?.status} ${run?.error ?? ''}`)
    for (const { status, claims, preferredId } of view.conflicts) {
      const sides = claims.map(
        (c) => `${c.id === preferredId ? '*' : ''}${c.place.title}: ${c.attribute} = ${c.value}`,
      )
      console.log(`  ${status} | ${sides.join(' | ')}`)
    }
    // Das nächste Dokument kostet wieder Geld, ohne dieses wäre der Test wertlos.
    if (run?.status !== 'fertig') process.exit(1)
  }
}
