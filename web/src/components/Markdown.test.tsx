import fc from 'fast-check'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Markdown, type Part } from './Markdown.tsx'

const render = (parts: Part[], live = false) =>
  renderToStaticMarkup(<Markdown className="x" parts={parts} live={live} />)
    .replace(/^<div class="markdown x">/, '')
    .replace(/<\/div>$/, '')
const html = (text: string, live = false) => render([{ text }], live)
const chip = (n: number) => <i>{n}</i>

describe('Markdown', () => {
  it('gestaltet, was in Antworten vorkommt', () => {
    expect(html('# Preis\n\nNur **62 €**, *netto*, `KZ-12`.')).toBe(
      '<h4 data-level="1">Preis</h4><p>Nur <strong>62 €</strong>, <em>netto</em>, <code>KZ-12</code>.</p>',
    )
    expect(html('- a\n  - b\n- c')).toBe(
      '<ul><li><p>a</p><ul><li><p>b</p></li></ul></li><li><p>c</p></li></ul>',
    )
    expect(html('```\n# a **b**\n```')).toBe('<pre><code># a **b**</code></pre>')
    expect(html('| A | B |\n|---|--:|\n| x | 1 |')).toBe(
      '<div class="table-scroll"><table><thead><tr><th>A</th><th data-align="right">B</th></tr></thead><tbody><tr><td>x</td><td data-align="right">1</td></tr></tbody></table></div>',
    )
  })

  it('behält die Nummern aus dem Text', () => {
    expect(html('1. a\n3. b')).toContain('<li value="3"><p>b')
    expect(html('1. a\n1. b')).not.toContain('value')
    expect(html('4. a')).toContain('<ol start="4">')
  })

  it('lässt wörtlich stehen, was keine Auszeichnung ist', () => {
    const star = 'Mitarbeiter*innen und Kolleg*innen'
    expect(html(star)).toBe(`<p>${star}</p>`)
    expect(render([{ text: star, className: 'u' }]).replace(/<[^>]+>/g, '')).toBe(star)
    expect(html('<script>x</script> &amp; ![b](http://x.y/z.png)')).not.toMatch(/<(script|img)/)
    expect(html('[a]: http://x.y')).toBe('<p>[a]: http://x.y</p>')
    expect(html('    eingerückt')).toBe('<p>eingerückt</p>')
  })

  it('verlinkt nur Webadressen', () => {
    expect(html('[a](https://x.y)')).toContain('href="https://x.y"')
    expect(html('[a](javascript:alert(1))')).toBe('<p>a</p>')
  })

  it('setzt Belege hinter das letzte sichtbare Zeichen ihres Stücks', () => {
    expect(render([{ text: 'Es sind **62 €**', after: chip(1) }, { text: ' im Monat.' }])).toBe(
      '<p>Es sind <strong>62 <span class="held">€<i>1</i></span></strong> im Monat.</p>',
    )
    expect(
      render([
        { text: '- a\n', after: chip(1) },
        { text: '- b', after: chip(2) },
      ]),
    ).toBe(
      '<ul><li><p><span class="held">a<i>1</i></span></p></li><li><p><span class="held">b<i>2</i></span></p></li></ul>',
    )
    const table = [{ text: '| A |\n|---|\n| x |\n', after: chip(1) }, { text: '| y |' }]
    expect(render(table)).toContain(
      '<td><span class="held">x<i>1</i></span></td></tr><tr><td>y</td>',
    )
    expect(render([{ text: '[a](https://x.y)', after: chip(1) }])).toContain('a</a><i>1</i>')
    expect(render([{ text: '', after: chip(1) }, { text: 'a' }])).toBe('<p><i>1</i></p><p>a</p>')
  })

  it('hält Belege am letzten Wort, außer es ist sehr lang', () => {
    expect(render([{ text: 'Es gilt weiter.', after: chip(1) }])).toBe(
      '<p>Es gilt <span class="held">weiter.<i>1</i></span></p>',
    )
    const long = 'x'.repeat(40)
    expect(render([{ text: long, after: chip(1) }])).toBe(`<p>${long}<i>1</i></p>`)
  })

  it('gestaltet Stücke auch über Auszeichnungen hinweg', () => {
    expect(render([{ text: 'a **b' }, { text: 'c** d', className: 'u' }])).toBe(
      '<p>a <strong>b<span class="u">c</span></strong><span class="u"> d</span></p>',
    )
  })

  it('schließt offenes Fett nur im laufenden Strom', () => {
    expect(html('Es sind **62', true)).toBe('<p>Es sind <strong>62</strong></p>')
    expect(html('Es sind **', true)).toBe('<p>Es sind</p>')
    expect(html('Es sind **62')).toBe('<p>Es sind **62</p>')
  })

  it('verliert weder Wörter noch Belege', () => {
    const token = fc.constantFrom(
      ...['wort', 'Ä1', '🧊', ' ', '\n', '\n\n', '**', '*', '_', '`', '```\n', '- ', '1. ', '> '],
      ...['# ', '|', '|---|\n', '\\', '<b>', '[', '](', ')', '&amp;', '    ', '\r\n', '\t', '﻿'],
    )
    const part = fc.array(token, { maxLength: 12 }).map((tokens) => tokens.join(''))
    fc.assert(
      fc.property(fc.array(part, { maxLength: 6 }), fc.boolean(), (texts, live) => {
        const output = render(
          texts.map((text, i) => ({ text, after: chip(i) })),
          live,
        )
        expect([...output.matchAll(/<i>(\d)<\/i>/g)].map((m) => Number(m[1]))).toEqual(
          texts.map((_, i) => i),
        )
        // Linkziele, Codesprache und überzählige Tabellenzellen sind absichtlich unsichtbar.
        const source = texts.join('')
        if (/\]\(|```|\|/.test(source)) return
        const words = (text: string) => text.match(/wort|Ä1|🧊/gu)?.length ?? 0
        expect(words(output.replace(/<i>\d<\/i>/g, ''))).toBe(words(source))
      }),
      { numRuns: 1000 },
    )
  })

  it('lässt in DOCX-Text stehen, was nicht vom Import stammt', () => {
    const docx = (text: string) =>
      renderToStaticMarkup(<Markdown className="x" kind="docx" parts={[{ text }]} />)
        .replace(/^<div[^>]*>/, '')
        .replace(/<\/div>$/, '')
    const literal = '* zzgl. *MwSt.* und **x** _y_ `z` [a](https://x.y)\n  - b\n---\n> c'
    expect(docx(literal).replaceAll('&gt;', '>')).toBe(`<p>${literal}</p>`)
    expect(docx('## 2.1 *Preis*\n\n\\# 5 C:\\*')).toBe(
      '<h5 data-level="2">2.1 *Preis*</h5><p># 5 C:\\*</p>',
    )
    expect(docx('| a\\|b |  | *c* |\n| 1 | 2 | 3 |')).toBe(
      '<div class="table-scroll"><table><tbody><tr><td>a|b</td><td></td><td>*c*</td></tr><tr><td>1</td><td>2</td><td>3</td></tr></tbody></table></div>',
    )
  })

  it('markiert eine Stelle über Auszeichnungen, Absätze und Code hinweg', () => {
    const text = 'Vor.\n\n## Preis\n\nEs sind **62 €**\n\n```\nnetto\n```\n\nNach.'
    const start = text.indexOf('## Preis')
    const end = text.indexOf('\n\nNach')
    const output = render([
      { text: text.slice(0, start) },
      { text: text.slice(start, end), mark: 'k' },
      { text: text.slice(end) },
    ])
    const marks = [...output.matchAll(/<mark([^>]*)>([^<]*)/g)]
    expect(marks.map((m) => m[2])).toEqual(['Preis', 'Es sind ', '62 €', 'netto'])
    expect(marks[0]?.[1]).not.toContain('data-continues')
    expect(marks[1]?.[1]).toContain('data-continues')
    expect(marks[3]?.[1]).not.toContain('data-continued')
  })
})
