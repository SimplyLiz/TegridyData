/**
 * Messung der Varianten, Schritt 1: Antworten erzeugen. Aufbau und Aufruf: docs/architecture/measurement.md
 *
 * pnpm versuch:varianten [--varianten A,B] [--laeufe 3] [--faelle N|id,id] [--teil dev|holdout] [--weiter <datei>]
 *   [--wissen <ordner>]  Kopie eines fertigen Wissensstands, statt neu zu erschließen
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { TOP_K } from '../../src/answer/answers.ts'
import { openAiCompatibleModel } from '../../src/answer/openai-compatible.ts'
import { ollamaEmbedder } from '../../src/embeddings/ollama.ts'
import { openAiStructuredModel } from '../../src/model/structured.ts'
import { main, openSplit } from './cli.ts'
import { prepareCorpus } from './corpus.ts'
import { allCases, appendLine, inputHash, type RunOptions, readAnswers } from './format.ts'
import { answerPromptHash, knowledgeHash, lisaPc } from './lisapc.ts'
import { openRun, pickCases, runVariants } from './runner.ts'
import { needsKnowledge, VARIANTS } from './variants.ts'

function positive(name: string, value: string): number {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1) throw new Error(`--${name}: ganze Zahl ab 1 erwartet`)
  return n
}

function gitSha(): string {
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: import.meta.dirname, encoding: 'utf8' }).trim()
  const changed = git('status', '--porcelain', '--untracked-files=no') !== ''
  return git('rev-parse', 'HEAD') + (changed ? '-geändert' : '')
}

await main(async (signal) => {
  const { values } = parseArgs({
    options: {
      varianten: { type: 'string' },
      laeufe: { type: 'string' },
      faelle: { type: 'string' },
      teil: { type: 'string' },
      weiter: { type: 'string' },
      wissen: { type: 'string' },
    },
  })
  // Beim Fortsetzen gilt, was nicht neu angegeben ist, weiter.
  const previous = values.weiter === undefined ? null : readAnswers(values.weiter)
  const before = previous?.options
  const part = values.teil ?? previous?.meta.split ?? 'dev'
  if (part !== 'dev' && part !== 'holdout') throw new Error('--teil: dev oder holdout erwartet')
  if (previous && part !== (previous.meta.split ?? 'dev')) {
    throw new Error(`${values.weiter} gehört nicht zu --teil ${part}`)
  }
  if (values.wissen !== undefined) {
    if (values.weiter !== undefined) throw new Error('--wissen und --weiter schließen sich aus')
    if (!existsSync(join(values.wissen, 'corpus.json'))) {
      throw new Error(`${values.wissen}: kein fertiger Import`)
    }
  }
  const sha = gitSha()
  const split = openSplit(part)
  const ids = allCases(split).map((c) => c.id)
  const options: RunOptions = {
    variants: values.varianten
      ? [...new Set(values.varianten.split(',').map((v) => v.trim()))]
      : (before?.variants ?? ['A', 'B']),
    runs: values.laeufe ? positive('laeufe', values.laeufe) : (before?.runs ?? 3),
    caseIds: values.faelle ? pickCases(ids, values.faelle) : (before?.caseIds ?? ids),
  }
  if (part === 'holdout') {
    if (options.variants.includes('C')) throw new Error('C läuft nur mit Entwicklungsfällen')
    if (sha.endsWith('-geändert')) throw new Error('Holdout nur mit eingechecktem Code')
  }
  const unknown = options.variants.filter((v) => !VARIANTS.has(v))
  if (unknown.length > 0) {
    throw new Error(
      `Unbekannte Variante ${unknown.join(', ')}. Es gibt: ${[...VARIANTS.keys()].join(', ')}`,
    )
  }

  const access = lisaPc()
  const embedder = ollamaEmbedder()
  const startedAt = new Date().toISOString()
  const dir = join(import.meta.dirname, 'results')
  mkdirSync(dir, { recursive: true })
  const path = values.weiter ?? join(dir, `${startedAt.replaceAll(':', '-')}.jsonl`)

  const withKnowledge = options.variants.some(needsKnowledge)
  if (values.wissen !== undefined && !withKnowledge) {
    throw new Error('--wissen braucht eine Variante mit Wissen')
  }
  // Vor dem Import, damit --weiter auch ein abgebrochenes Erschließen fortsetzt.
  const done = openRun(
    path,
    {
      type: 'meta',
      model: access.model,
      embedder: embedder.model,
      promptHash: await answerPromptHash(access.model),
      inputHash: inputHash(split),
      topK: TOP_K,
      split: part,
      ...(withKnowledge && { knowledgeHash: await knowledgeHash(access.model) }),
      gitSha: sha,
      startedAt,
      options,
    },
    values.weiter !== undefined,
  )
  console.log(path)
  if (values.wissen !== undefined) {
    cpSync(values.wissen, `${path.replace(/\.jsonl$/, '')}.wissen`, { recursive: true })
  }

  console.log('Dokumente werden importiert …')
  const corpus = await prepareCorpus(
    split,
    embedder,
    withKnowledge
      ? {
          model: openAiStructuredModel(access),
          dir: `${path.replace(/\.jsonl$/, '')}.wissen`,
          signal,
          log: console.log,
        }
      : undefined,
  )
  try {
    if (signal.aborted) return
    let failed = 0
    await runVariants({
      split,
      corpus,
      createModel: (recordUsage, recordRequest) =>
        openAiCompatibleModel({
          ...access,
          recordUsage,
          fetch: (url, init) => {
            recordRequest(String(init?.body))
            return fetch(url, init)
          },
        }),
      options,
      done,
      signal,
      write(row) {
        appendLine(path, row)
        if (row.error !== null) failed++
        console.log(
          `Lauf ${row.run}, ${row.caseId}, ${row.variant}: ${(row.totalMs / 1000).toFixed(1)} s, ` +
            (row.error === null ? row.stop : `gescheitert: ${row.error}`),
        )
      },
    })
    if (signal.aborted) console.log('Abgebrochen.')
    if (failed > 0) console.log(`${failed} Antworten gescheitert.`)
    if (failed > 0 || signal.aborted) console.log(`Fortsetzen mit --weiter ${path}`)
  } finally {
    corpus.close()
  }
})
