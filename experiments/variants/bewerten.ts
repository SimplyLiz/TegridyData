/**
 * Messung A gegen B, Schritt 2: Antworten bewerten. Aufbau und Aufruf: docs/architecture/measurement.md
 *
 * pnpm versuch:varianten:bewerten <datei>   (nochmals aufrufen setzt fort)
 */
import { existsSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { parseArgs } from 'node:util'
import { main, openSplit } from './cli.ts'
import {
  appendLine,
  CRITERIA,
  checkInput,
  cutUnfinishedLine,
  JUDGE_FORMAT,
  type JudgeMeta,
  type JudgeRow,
  readAnswers,
  readJudgements,
} from './format.ts'
import { JUDGE_PROMPT_HASH, judgeAnswers, openAiCompatibleJudge } from './judge.ts'
import { lisaPc } from './lisapc.ts'
import { chooseSample, renderSample } from './sample.ts'

await main(async (signal) => {
  const { positionals } = parseArgs({ allowPositionals: true })
  const [path] = positionals
  if (!path || positionals.length > 1) throw new Error('Aufruf: … <Antwortdatei>')
  const answers = readAnswers(path)
  const split = openSplit(answers.meta.split)
  checkInput(answers.meta, split)
  const judge = openAiCompatibleJudge(lisaPc())

  // Anderer Richter oder anderer Prompt, andere Datei: Urteile mischen sich nie.
  const name = judge.name.replace(/[^\w.-]+/g, '-')
  const base = `${path.replace(/\.jsonl$/, '')}.urteile-${name}-${JUDGE_PROMPT_HASH.slice(0, 8)}`
  const target = `${base}.jsonl`
  const meta: JudgeMeta = {
    type: 'meta',
    format: JUDGE_FORMAT,
    judge: judge.name,
    promptHash: JUDGE_PROMPT_HASH,
    answers: basename(path),
    startedAt: new Date().toISOString(),
  }
  let previous: JudgeRow[] = []
  if (existsSync(target)) {
    const log = readJudgements(target)
    if (log.meta.judge !== meta.judge || log.meta.promptHash !== meta.promptHash) {
      throw new Error(`${target} gehört zu einem anderen Richter oder Prompt`)
    }
    previous = log.rows
    cutUnfinishedLine(target)
  } else appendLine(target, meta)
  console.log(target)

  let count = 0
  let retry = 0
  await judgeAnswers({
    split,
    judge,
    answers: answers.rows,
    previous,
    signal,
    write(row) {
      appendLine(target, row)
      const failed = CRITERIA.map((name) => row[name]).filter((v) => !v.ok)
      if (failed.some((v) => !v.ok && v.retry)) retry++
      console.log(
        `${++count}: ${row.caseId}, ${failed.length} von ${CRITERIA.length} nicht bewertbar`,
      )
    },
  })
  if (signal.aborted || retry > 0) {
    console.log(`${retry} Antworten wegen gescheiterter Anfragen offen. Nochmals aufrufen.`)
    return
  }
  if (existsSync(`${base}.stichprobe.md`)) {
    console.log('Die Stichprobe gibt es schon, sie bleibt unverändert.')
    return
  }
  const sample = renderSample(split, chooseSample(answers.rows), readJudgements(target).rows)
  writeFileSync(`${base}.schluessel.json`, `${JSON.stringify(sample.key, null, 2)}\n`)
  writeFileSync(`${base}.stichprobe.md`, sample.markdown, { flag: 'wx' })
  console.log(`Stichprobe: ${base}.stichprobe.md`)
})
