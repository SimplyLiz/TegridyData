import { randomUUID } from 'node:crypto'
import { expect, type Page, test } from '@playwright/test'

const password = process.env.E2E_PASSWORD ?? 'mock'

// Eigene Kennung je Lauf: Ein echter Server kennt die Dateien früherer Läufe noch.
const run = randomUUID().slice(0, 8)

const filler = (topic: string) =>
  `${topic}: Die Abteilung prüft den Vorgang und meldet das Ergebnis an die Geschäftsleitung. `.repeat(
    4,
  )

const textFile = {
  name: `wartungsvertrag-${run}.txt`,
  mimeType: 'text/plain',
  buffer: Buffer.from(
    [
      ...Array.from({ length: 25 }, (_, i) => filler(`Punkt ${i + 1}`)),
      `Die Wartungspauschale für Kühlzelle ${run} beträgt 418 € netto je Quartal.`,
      ...Array.from({ length: 25 }, (_, i) => filler(`Anhang ${i + 1}`)),
    ].join('\n\n'),
  ),
}

async function pdfFile(page: Page) {
  const paragraphs = Array.from({ length: 30 }, (_, i) => `<p>${filler(`Abschnitt ${i + 1}`)}</p>`)
  await page.setContent(`<html lang="de"><body style="font: 12pt serif">
    <h1>Mietvertrag ${run}</h1>${paragraphs.join('')}
    <p>Die Lagermiete für Halle ${run} beträgt 2.350 € monatlich, fällig am dritten Werktag.</p>
    </body></html>`)
  const buffer = await page.pdf({ format: 'A4', margin: { top: '2cm', left: '2cm', right: '2cm' } })
  return { name: `mietvertrag-${run}.pdf`, mimeType: 'application/pdf', buffer }
}

test('vom Upload über die Frage zur markierten Stelle', async ({ page }) => {
  const problems: string[] = []
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) problems.push(message.text())
  })
  const pdf = await pdfFile(page)

  await page.goto('/')
  await page.getByLabel('Name', { exact: true }).fill(process.env.E2E_USER ?? 'mock')
  await page.getByLabel('Passwort', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Anmelden' }).click()

  const sources = page.getByRole('region', { name: 'Quellen' })
  await page.getByTestId('upload').setInputFiles([textFile, pdf])
  for (const name of ['wartungsvertrag', 'mietvertrag']) {
    const box = sources.getByRole('checkbox', { name: new RegExp(`${name}-${run}`) })
    await expect(box).toBeChecked({ timeout: 60_000 })
  }

  const cases = [
    {
      question: `Wie hoch ist die Wartungspauschale für Kühlzelle ${run}?`,
      title: 'wartungsvertrag',
    },
    { question: `Wie hoch ist die Lagermiete für Halle ${run}?`, title: 'mietvertrag' },
  ]
  const evidence = page.locator('.evidence')
  for (const { question, title } of cases) {
    await page.getByLabel('Frage an die ausgewählten Quellen').fill(question)
    await page.getByRole('button', { name: 'Fragen', exact: true }).click()
    const answer = page.getByRole('article').filter({ hasText: question })
    await expect(answer.getByText(/^Fertig/)).toBeVisible({ timeout: 60_000 })

    const citation = answer.getByRole('button', { name: new RegExp(`${title}-${run}`) }).first()
    await citation.click()
    await expect(evidence.getByRole('heading', { name: new RegExp(title) })).toBeVisible()
    await expect(evidence.getByTestId('mark').first()).toBeInViewport()
    // Gescrollt wird nur das Dokument, die Seite bleibt stehen und die Kopfleiste oben.
    await expect.poll(async () => (await page.locator('.topbar').boundingBox())?.y).toBe(0)
    if (title === 'mietvertrag') {
      const marked = evidence.locator('.pdf-page', { has: page.getByTestId('mark') }).first()
      await expect(marked.locator('canvas')).toBeVisible()
      await expect(marked).toContainText(`Halle ${run}`)
    } else {
      await expect(evidence.getByTestId('mark')).toContainText(`Kühlzelle ${run} beträgt 418 €`)
    }
  }

  await page.keyboard.press('Escape')
  await expect(evidence).toBeHidden()
  for (const name of ['wartungsvertrag', 'mietvertrag']) {
    await sources.getByRole('button', { name: new RegExp(`Aktionen für ${name}-${run}`) }).click()
    await sources.getByRole('button', { name: 'Löschen', exact: true }).click()
    await sources.getByRole('button', { name: 'Endgültig löschen' }).click()
    await expect(sources.getByRole('checkbox', { name: new RegExp(`${name}-${run}`) })).toHaveCount(
      0,
    )
  }
  const deleted = page.getByRole('article').filter({ hasText: 'Wartungspauschale' })
  await deleted
    .getByRole('button', { name: new RegExp(`wartungsvertrag-${run}`) })
    .first()
    .click()
  await expect(evidence).toContainText('Die Quelle wurde gelöscht.')
  await expect(evidence).toContainText('418 €')
  expect(problems).toEqual([])
})
