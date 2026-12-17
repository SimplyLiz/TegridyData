import { expect, it } from 'vitest'
import { privacyNote } from './privacy.ts'

it('nennt je Anbieter, was er bekommt', () => {
  expect(privacyNote({ search: 'openai', answers: 'anthropic', knowledge: 'anthropic' })).toBe(
    'An OpenAI gehen Dokumente und Fragen. An Anthropic gehen Fragen, Chatverlauf und Textstellen, bei der Konfliktprüfung ganze Dokumente.',
  )
})

it('nennt nur Anbieter, die wirklich eingestellt sind', () => {
  const note = privacyNote({ search: 'eigen', answers: null, knowledge: 'anthropic' })
  expect(note).toBe('An Anthropic gehen bei der Konfliktprüfung ganze Dokumente.')
})

it('ohne fremden Anbieter bleibt alles beim Betreiber', () => {
  const own =
    'Dokumente und Fragen gehen nur an Modellserver, die der Betreiber selbst eingerichtet hat.'
  expect(privacyNote({ search: 'eigen', answers: 'eigen', knowledge: 'eigen' })).toBe(own)
  expect(privacyNote({ search: 'eigen', answers: null, knowledge: null })).toBe(own)
})
