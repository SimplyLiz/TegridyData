import { expect, it } from 'vitest'
import { isSupported } from './fileKinds.ts'

it('nimmt genau die unterstützten Endungen', () => {
  for (const name of ['a.pdf', 'a.DOCX', 'a.b.md', 'a.markdown', 'a.txt'])
    expect(isSupported(name)).toBe(true)
  for (const name of ['a.doc', 'a.mdx', 'md', 'a.txt.zip', 'a.docx.tmp'])
    expect(isSupported(name)).toBe(false)
})
