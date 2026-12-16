/**
 * Antworten mit der dritten Fassung des Richters bewerten. Nochmals aufrufen setzt fort.
 *
 * node experiments/variants/richter/bewerten.ts <Antwortdatei> --nur kalibrierung|validierung|alle
 *   [--schluessel <Datei mit Antworten als JSON-Liste>]
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { parseArgs } from 'node:util'
import { devSplit, main } from '../cli.ts'
import {
  type AnswerRow,
  allCases,
  appendLine,
  checkInput,
  cutUnfinishedLine,
  hashOf,
  JUDGE_FORMAT,
  type JudgeRow,
  readAnswers,
  readJudgements,
  rowKey,
} from '../format.ts'
import { openAiCompatibleJudge } from '../judge.ts'
import { lisaPc } from '../lisapc.ts'
import {
  judgeAll,
  openCalls,
  POINTS_PROMPT,
  type Point,
  pointsFor,
  RICHTER_HASH,
} from './richter.ts'

await main(async (signal) => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { nur: { type: 'string' }, schluessel: { type: 'string' } },
  })
  const [path] = positionals
  if (!path) throw new Error('Aufruf: … <Antwortdatei> --nur kalibrierung|validierung|alle')
  const split = devSplit()
  const answers = readAnswers(path)
  checkInput(answers.meta, split)
  const stem = path.replace(/\.jsonl$/, '')
  const judge = openAiCompatibleJudge({ ...lisaPc(), maxTokens: 4000 })

  const selection = JSON.parse(readFileSync(`${stem}.validierung.auswahl.json`, 'utf8')) as {
    kalibrierung: string[]
    auswahl: string[]
  }
  const only: Record<string, (row: AnswerRow) => boolean> = {
    kalibrierung: (r) => selection.kalibrierung.includes(r.caseId),
    validierung: (r) => selection.auswahl.includes(rowKey(r)),
    alle: () => true,
  }
  const wanted = only[values.nur ?? '']
  if (!wanted) throw new Error('--nur kalibrierung|validierung|alle')
  const list = values.schluessel
    ? (JSON.parse(readFileSync(values.schluessel, 'utf8')) as string[])
    : null
  const rows = answers.rows.filter((r) => wanted(r) && (!list || list.includes(rowKey(r))))

  // Die Angaben stehen fest, bevor eine Antwort bewertet wird, und gelten für alle Varianten gleich.
  const pointsPath = `${stem}.angaben-${hashOf([judge.name, POINTS_PROMPT]).slice(0, 8)}.json`
  const stored: Record<string, Point[]> = existsSync(pointsPath)
    ? JSON.parse(readFileSync(pointsPath, 'utf8'))
    : {}
  for (const c of allCases(split)) {
    if (stored[c.id] || !rows.some((r) => r.caseId === c.id)) continue
    const found = await pointsFor(judge, c, signal)
    if (signal.aborted) return
    if (!found.ok) throw new Error(`${c.id}: Angaben gescheitert, ${found.reason}`)
    stored[c.id] = found.value
    writeFileSync(pointsPath, `${JSON.stringify(stored, null, 2)}\n`)
  }

  const name = judge.name.replace(/[^\w.-]+/g, '-')
  const target = `${stem}.urteile-${name}-${RICHTER_HASH.slice(0, 8)}.jsonl`
  let previous: JudgeRow[] = []
  if (existsSync(target)) {
    cutUnfinishedLine(target)
    previous = readJudgements(target).rows
  } else {
    appendLine(target, {
      type: 'meta',
      format: JUDGE_FORMAT,
      judge: judge.name,
      promptHash: RICHTER_HASH,
      answers: basename(path),
      startedAt: new Date().toISOString(),
      gitSha: execFileSync('git', ['describe', '--always', '--dirty', '--abbrev=40'], {
        encoding: 'utf8',
      }).trim(),
      config: {
        temperature: 0,
        maxTokens: 4000,
        thinking: false,
        angaben: basename(pointsPath),
      },
    })
  }
  console.log(`${target}: ${rows.length} Antworten gewählt`)
  let count = 0
  let retry = 0
  await judgeAll({
    split,
    judge,
    answers: rows,
    points: new Map(Object.entries(stored)),
    previous,
    signal,
    write(row) {
      appendLine(target, row)
      if (openCalls(row) > 0) retry++
      console.log(`${++count}: ${rowKey(row)}`)
    },
  })
  console.log(`${count} neu bewertet, ${retry} wegen gescheiterter Anfragen offen`)
})
