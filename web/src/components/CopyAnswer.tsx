import { useEffect, useState } from 'react'
import type { AnswerView } from '../../../src/shared/api.ts'
import { answerAsText } from '../lib/answer.ts'
import { Icon } from './Icon.tsx'
import { useKnowledgeContext } from './knowledge/context.ts'

const labels = {
  bereit: 'Mit Belegen kopieren',
  kopiert: 'Kopiert',
  fehler: 'Kopieren nicht möglich',
}

export function CopyAnswer({ answer }: { answer: AnswerView }) {
  const { titleOf } = useKnowledgeContext()
  const [state, setState] = useState<keyof typeof labels>('bereit')

  useEffect(() => {
    if (state === 'bereit') return
    const timer = setTimeout(() => setState('bereit'), 2500)
    return () => clearTimeout(timer)
  }, [state])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(answerAsText(answer, titleOf))
      setState('kopiert')
    } catch {
      setState('fehler')
    }
  }

  return (
    <button type="button" className="copy" onClick={() => void copy()}>
      <Icon name={state === 'kopiert' ? 'check' : 'copy'} />
      <span aria-live="polite">{labels[state]}</span>
    </button>
  )
}
