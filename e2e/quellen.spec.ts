import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { ask, createNotebook, deleteNotebook, docx, login, sources, upload } from './app.ts'

const run = randomUUID().slice(0, 8)
const words = 'Anfahrt Pauschale Techniker Wartung Vertrag Frist Werktag Anlage Prüfung Bericht'

test.beforeEach(async ({ page }, info) => {
  await login(page)
  await createNotebook(page, `${info.title.slice(0, 40)} ${run}`)
})
test.afterEach(({ page }) => deleteNotebook(page))

test('Vorschlag „neue Fassung“ annehmen', async ({ page }) => {
  await upload(page, 'preisliste-2025.txt', `${words}. Der Preis beträgt 54 €.`)
  await upload(page, 'preisliste-2026.txt', `${words}. Der Preis beträgt 62 €.`)
  const suggestion = sources(page).getByRole('group', { name: 'Vorschlag: neue Fassung' })
  await expect(suggestion).toContainText('neuen Fassung von „preisliste-2025“')
  await expect(suggestion).toContainText(/Der (Name ist fast|Inhalt ist zum großen Teil) gleich\./)

  await suggestion.getByRole('button', { name: 'Als neue Fassung übernehmen' }).click()
  await expect(suggestion).toHaveCount(0)
  await expect(
    sources(page).getByRole('button', { name: 'Aktionen für preisliste-2026' }),
  ).toBeFocused()
  await expect(sources(page).getByRole('checkbox')).toHaveCount(1)
  await sources(page).getByRole('button', { name: '1 frühere Fassung' }).click()
  await expect(
    sources(page).getByRole('checkbox', { name: 'preisliste-2025.txt durchsuchen' }),
  ).not.toBeChecked()
})

test('Vorschlag „neue Fassung“ ablehnen', async ({ page }) => {
  await upload(page, 'aushang.txt', `${words}. Der Preis beträgt 54 €.`)
  await upload(page, 'rundmail.txt', `${words}. Der Preis beträgt 62 €.`)
  const suggestion = sources(page).getByRole('group', { name: 'Vorschlag: neue Fassung' })
  await expect(suggestion).toContainText('Der Inhalt ist zum großen Teil gleich.')
  await suggestion.getByRole('button', { name: 'Eigene Quelle behalten' }).click()
  await expect(suggestion).toHaveCount(0)
  await expect(sources(page).getByRole('button', { name: 'Aktionen für rundmail' })).toBeFocused()
  await page.reload()
  await expect(sources(page).getByRole('checkbox', { checked: true })).toHaveCount(2)
  await expect(suggestion).toHaveCount(0)
})

const paragraphs = [
  { level: 1, text: `Regelung ${run}` },
  ...Array.from({ length: 30 }, (_, i) => ({ text: `Vorbemerkung ${i + 1} ohne Belang.` })),
  { level: 2, text: 'Pauschalen' },
  { text: `Die Übernachtungspauschale ${run} beträgt 95 € je Nacht.` },
  ...Array.from({ length: 30 }, (_, i) => ({ text: `Nachbemerkung ${i + 1} ohne Belang.` })),
]
const markdown = paragraphs
  .map((p) => ('level' in p ? `${'#'.repeat(p.level)} ${p.text}` : p.text))
  .join('\n\n')

for (const [ending, file] of [
  ['md', markdown],
  ['markdown', markdown],
  ['docx', docx(paragraphs)],
] as const) {
  test(`Beleg in ${ending} öffnen`, async ({ page }) => {
    await upload(page, `regelung.${ending}`, file)
    const answer = await ask(page, `Wie hoch ist die Übernachtungspauschale ${run}?`)
    await answer
      .getByRole('button', { name: /regelung/ })
      .first()
      .click()
    const marks = page.getByTestId('mark')
    await expect(marks.last()).toBeInViewport()
    expect((await marks.allTextContents()).join('')).toContain(`${run} beträgt 95 € je Nacht.`)
    const original = page.locator('.original-text')
    await expect(original).toHaveText(paragraphs.map((p) => p.text).join(''), {
      useInnerText: false,
    })
    await expect(original.getByRole('heading', { name: 'Pauschalen', exact: true })).toBeVisible()
  })
}

test('eine Stelle über Überschrift und Absätze ist ganz markiert', async ({ page }) => {
  const quoted = `Vorbemerkung 30 ohne Belang.\n\n## Pauschalen\n\nDie Übernachtungspauschale ${run} beträgt 95 € je Nacht.\n\nNachbemerkung 1`
  const start = markdown.indexOf(quoted)
  expect(start).toBeGreaterThan(0)
  await page.route('**/answers', async (route) => {
    const response = await route.fetch()
    const answers = (await response.json()) as {
      segments: { citations: { start: number; end: number; quoted: string }[] }[]
    }[]
    for (const { segments } of answers)
      for (const { citations } of segments)
        for (const citation of citations)
          Object.assign(citation, { start, end: start + quoted.length, quoted })
    await route.fulfill({ response, json: answers })
  })
  await upload(page, 'regelung.md', markdown)
  const answer = await ask(page, `Wie hoch ist die Übernachtungspauschale ${run}?`)
  await expect(answer.getByText(/^Fertig/)).toBeVisible({ timeout: 60_000 })
  await page.reload()
  await answer
    .getByRole('button', { name: /regelung/ })
    .first()
    .click()
  const marks = page.getByTestId('mark')
  // Die Rauten der Überschrift sind Auszeichnung und nicht zu sehen.
  await expect(marks).toHaveCount(4)
  expect(await marks.allTextContents()).toEqual(quoted.replace('## ', '').split('\n\n'))
  await expect(marks.first()).toBeInViewport()
})

for (const [ending, file] of [
  ['txt', (text: string) => text],
  ['docx', (text: string) => docx([{ text }])],
] as const) {
  test(`Sternchen in ${ending} bleiben wörtlich`, async ({ page }) => {
    const text = `* Zuschlag ${run} gilt *nicht* am Wochenende, siehe **Anlage**.`
    await upload(page, `zuschlag.${ending}`, file(text))
    const answer = await ask(page, `Wann gilt der Zuschlag ${run}?`)
    // Fundstellen stehen nur ohne Modell in der Antwort; mit Modell zählt die Stelle im Original.
    if (!process.env.E2E_BASE_URL) {
      await expect(answer.locator('.finding').first()).toContainText(text)
    }
    await answer
      .getByRole('button', { name: /zuschlag/ })
      .first()
      .click()
    await expect(page.locator('.original-text')).toHaveText(text)
    const mark = page.getByTestId('mark')
    if (!process.env.E2E_BASE_URL) {
      await expect(mark).toHaveText(text)
    } else {
      // Ein Modell zitiert oft nur einen Teil; markiert ist wörtlich, was es zitiert hat.
      await expect(mark).toContainText('*nicht*')
      expect(text).toContain(await mark.textContent())
    }
  })
}

test('ein unbekannter Dateityp wird abgelehnt', async ({ page }) => {
  await page.getByTestId('upload').setInputFiles({
    name: 'tabelle.xlsx',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('x'),
  })
  await expect(sources(page).getByRole('alert')).toHaveText(
    'Unterstützt werden PDF, DOCX, Markdown und TXT.',
  )
})
