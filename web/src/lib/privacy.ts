import { createContext, useContext } from 'react'
import type { DataFlow } from '../../../src/shared/api.ts'

/** Sagt, welcher Anbieter was bekommt. Grundlage sind die eingestellten Modelle, keine Absicht. */
export function privacyNote({ search, answers, knowledge }: DataFlow): string {
  const toAnthropic = [
    answers === 'anthropic' && 'Fragen, Chatverlauf und Textstellen',
    knowledge === 'anthropic' && 'bei der Konfliktprüfung ganze Dokumente',
  ].filter(Boolean)
  const sentences = [
    search === 'openai' && 'An OpenAI gehen Dokumente und Fragen.',
    toAnthropic.length > 0 && `An Anthropic gehen ${toAnthropic.join(', ')}.`,
  ].filter(Boolean)
  return (
    sentences.join(' ') ||
    'Dokumente und Fragen gehen nur an Modellserver, die der Betreiber selbst eingerichtet hat.'
  )
}

const Context = createContext<string | null>(null)

export const PrivacyProvider = Context.Provider

export const usePrivacyNote = () => useContext(Context)
