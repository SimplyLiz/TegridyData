/**
 * Messung A gegen B, Schritt 1: Antworten erzeugen. Aufbau und Aufruf: docs/architecture/measurement.md
 *
 * pnpm versuch:varianten [--varianten A,B] [--laeufe 3] [--faelle N] [--weiter <datei>]
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { TOP_K } from '../../src/answer/answers.ts'
import { openAiCompatibleModel } from '../../src/answer/openai-compatible.ts'
import { ollamaEmbedder } from '../../src/embeddings/ollama.ts'
import { devSplit, main } from './cli.ts'
import { prepareCorpus } from './corpus.ts'
import { allCases, appendLine, inputHash, type RunOptions, readAnswers } from './format.ts'
import { answerPromptHash, lisaPc } from './lisapc.ts'
import { openRun, runVariants, spread } from './runner.ts'
import { VARIANTS } from './variants.ts'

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
      weiter: { type: 'string' },
    },
  })
  const split = devSplit()
  const ids = allCases(split).map((c) => c.id)
  // Beim Fortsetzen gilt, was nicht neu angegeben ist, weiter.
  const before = values.weiter === undefined ? null : readAnswers(values.weiter).options
  const options: RunOptions = {
    variants: values.varianten
      ? [...new Set(values.varianten.split(',').map((v) => v.trim()))]
      : (before?.variants ?? ['A', 'B']),
    runs: values.laeufe ? positive('laeufe', values.laeufe) : (before?.runs ?? 3),
    caseIds: values.faelle
      ? spread(ids, positive('faelle', values.faelle))
      : (before?.caseIds ?? ids),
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

  console.log('Dokumente werden importiert …')
  const corpus = await prepareCorpus(split, embedder)
  try {
    if (signal.aborted) return
    const done = openRun(
      path,
      {
        type: 'meta',
        model: access.model,
        embedder: embedder.model,
        promptHash: await answerPromptHash(access.model),
        inputHash: inputHash(split),
        topK: TOP_K,
        gitSha: gitSha(),
        startedAt,
        options,
      },
      values.weiter !== undefined,
    )
    console.log(path)
    let failed = 0
    await runVariants({
      split,
      corpus,
      createModel: (recordUsage) => openAiCompatibleModel({ ...access, recordUsage }),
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
