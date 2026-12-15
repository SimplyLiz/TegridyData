import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { chatIdOf, chatPath, notebookIdOf, notebookPath, resolveNotebook } from './route.ts'

describe('Adresse', () => {
  it('führt für jede ID zurück zur ID', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, unit: 'grapheme' }), (id) => {
        expect(notebookIdOf(notebookPath(id))).toBe(id)
      }),
    )
  })

  it('führt mit Chat zurück zu beiden IDs', () => {
    const id = fc.string({ minLength: 1, unit: 'grapheme' })
    fc.assert(
      fc.property(id, id, (notebook, chat) => {
        const path = chatPath(notebook, chat)
        expect([notebookIdOf(path), chatIdOf(path)]).toEqual([notebook, chat])
      }),
    )
    for (const path of ['/n/1', '/n/1/c', '/n/1/c/']) expect(chatIdOf(path)).toBeNull()
  })

  it('nennt sonst kein Notebook', () => {
    for (const path of ['/', '/n/', '/n', '/x/1', '/n/1/2']) expect(notebookIdOf(path)).toBeNull()
  })

  it('hält kaputte Kodierung aus', () => {
    expect(notebookIdOf('/n/%E0%A4%A')).toBe('%E0%A4%A')
  })
})

describe('resolveNotebook', () => {
  const all = [{ id: 'a' }, { id: 'b' }]

  it('nimmt das genannte', () => {
    expect(resolveNotebook('/n/b', all)).toEqual({ current: { id: 'b' }, missing: false })
  })

  it('nimmt ohne Angabe still das erste', () => {
    expect(resolveNotebook('/', all)).toEqual({ current: { id: 'a' }, missing: false })
  })

  it('meldet ein unbekanntes', () => {
    expect(resolveNotebook('/n/weg', all)).toEqual({ current: { id: 'a' }, missing: true })
  })
})
