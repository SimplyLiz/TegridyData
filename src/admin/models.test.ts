import { describe, expect, it } from 'vitest'
import { Store } from '../store/store.ts'
import { resolveModels } from './models.ts'

describe('Einstellungen im Store', () => {
  it('speichert, überschreibt und löscht', () => {
    const store = new Store(':memory:')
    expect(store.admin.settings()).toEqual({})
    store.admin.setSetting('answer_model', 'claude-haiku-5-5')
    store.admin.setSetting('answer_model', 'claude-sonnet-5-5')
    store.admin.setSetting('embeddings', 'bge-m3')
    expect(store.admin.settings()).toEqual({
      answer_model: 'claude-sonnet-5-5',
      embeddings: 'bge-m3',
    })
    store.admin.setSetting('answer_model', null)
    expect(store.admin.settings()).toEqual({ embeddings: 'bge-m3' })
    store.close()
  })
})

describe('resolveModels', () => {
  const resolve = (
    saved: Record<string, string>,
    env: Record<string, string> = {},
    masterKey = true,
  ) => {
    const logs: string[] = []
    const result = resolveModels({ saved, env, masterKey, log: (m) => logs.push(m) })
    return { result, logs }
  }

  it('ohne alles: Sprachmodelle aus, bge-m3', () => {
    expect(resolve({}).result).toEqual({
      answerModel: { value: 'off', source: 'default' },
      knowledgeModel: { value: 'off', source: 'default' },
      embeddings: { value: 'bge-m3', source: 'default' },
    })
  })

  it('Datenbank vor Umgebung vor Standard', () => {
    const env = { ANCS_ANSWER_MODEL: 'claude-haiku-5-5', ANCS_EMBEDDINGS: 'text-embedding-3-small' }
    const { result } = resolve({ answer_model: 'off', knowledge_model: 'claude-sonnet-5-5' }, env)
    expect(result).toEqual({
      answerModel: { value: 'off', source: 'db' },
      knowledgeModel: { value: 'claude-sonnet-5-5', source: 'db' },
      embeddings: { value: 'text-embedding-3-small', source: 'env' },
    })
  })

  it('ungültiger Wert in der Datenbank: gemeldet und übergangen, kein Abbruch', () => {
    const { result, logs } = resolve(
      { answer_model: 'gpt-9', embeddings: 'text-embedding-3-large' },
      { ANCS_ANSWER_MODEL: 'claude-haiku-5-5' },
      false,
    )
    expect(result.answerModel).toEqual({ value: 'claude-haiku-5-5', source: 'env' })
    expect(result.embeddings).toEqual({ value: 'bge-m3', source: 'default' })
    expect(logs).toHaveLength(2)
    expect(logs.join('\n')).toContain('answer_model=gpt-9')
    expect(logs.join('\n')).toContain('ANCS_MASTER_KEY')
  })

  it('ungültige Umgebung bricht ab wie bisher', () => {
    expect(() => resolve({}, { ANCS_ANSWER_MODEL: 'off' })).toThrow(
      /ANCS_ANSWER_MODEL ist ungültig/,
    )
    expect(() => resolve({}, { ANCS_EMBEDDINGS: 'ada' })).toThrow(/ANCS_EMBEDDINGS ist ungültig/)
    expect(() => resolve({}, { ANCS_EMBEDDINGS: 'text-embedding-3-small' }, false)).toThrow(
      /braucht ANCS_MASTER_KEY/,
    )
    // Überschreibt die Datenbank, stört das fehlende ANCS_MASTER_KEY nicht.
    const env = { ANCS_EMBEDDINGS: 'text-embedding-3-small' }
    expect(resolve({ embeddings: 'bge-m3' }, env, false).result.embeddings.source).toBe('db')
  })
})
