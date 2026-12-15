import { expect, it } from 'vitest'
import type { ImportStatus, NotebookView, VersionView } from '../../../src/shared/api.ts'
import { selectionChange } from './selection.ts'

const version = (id: string, selected: boolean, status: ImportStatus = 'durchsuchbar') =>
  ({ id, selected, import: { status } }) as VersionView

it('wählt nur neueste, durchsuchbare Fassungen und wählt alle ab', () => {
  const notebook = {
    sources: [
      { versions: [version('a2', false), version('a1', false)] },
      { versions: [version('b2', true), version('b1', true)] },
      { versions: [version('c1', false, 'laeuft')] },
    ],
  } as NotebookView
  expect(selectionChange(notebook, true)).toEqual(['a2'])
  expect(selectionChange(notebook, false)).toEqual(['b2', 'b1'])
})
