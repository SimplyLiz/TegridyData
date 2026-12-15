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
      '<p>Es sind <strong>62 €<i>1</i></strong> im Monat.</p>',
    )
    expect(
      render([
        { text: '- a\n', after: chip(1) },
        { text: '- b', after: chip(2) },
      ]),
    ).toBe('<ul><li><p>a<i>1</i></p></li><li><p>b<i>2</i></p></li></ul>')
    const table = [{ text: '| A |\n|---|\n| x |\n', after: chip(1) }, { text: '| y |' }]
    expect(render(table)).toContain('<td>x<i>1</i></td></tr><tr><td>y</td>')
    expect(render([{ text: '[a](https://x.y)', after: chip(1) }])).toContain('a</a><i>1</i>')
    expect(render([{ text: '', after: chip(1) }, { text: 'a' }])).toBe('<p><i>1</i></p><p>a</p>')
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
})
