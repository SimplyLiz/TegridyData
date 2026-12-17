import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { ask, createNotebook, login, novara, openConflicts, sources, uploadNovara } from './app.ts'

test.skip(Boolean(process.env.E2E_BASE_URL), 'braucht den Mock')

const broken = { status: 500, json: { error: 'Die Datenbank antwortet nicht.' } }
const noConflict = /Kein Widerspruch/

test('ein gescheitertes Erschließen lässt sich wiederholen', async ({ page }) => {
  await login(page)
  await createNotebook(page, 'Erschließen scheitert')
  const { name, path } = novara('01')
  await page.getByTestId('upload').setInputFiles({
    name: `stockt ${name}`,
    mimeType: 'application/pdf',
    buffer: readFileSync(path),
  })
  const list = sources(page)
  await expect(list.getByText(/Erschließen gescheitert nach 4 von/)).toBeVisible()
  await expect(list).toContainText('Das Modell hat nicht rechtzeitig geantwortet.')
  const overview = await openConflicts(page)
  await expect(overview).toContainText('0 von 1 Fassung abgeglichen')
  await expect(overview).not.toContainText(noConflict)

  await list.getByRole('button', { name: 'Erschließen wiederholen' }).click()
  await expect(list.getByText('Durchsuchbar, Wissen erschlossen')).toBeVisible()
  await expect(overview).toContainText('Kein Widerspruch bekannt.')
})

test('Wissensstand und Änderungen nennen einen Fehler und laden erneut', async ({ page }) => {
  await login(page)
  await createNotebook(page, 'Wissen fällt aus')
  await uploadNovara(page, '03', '04')
  const knowledge = /\/notebooks\/[^/]+\/knowledge$/
  await page.route(knowledge, (route) => route.fulfill(broken))
  await page.reload()
  const overview = await openConflicts(page)
  const alert = overview.getByRole('alert')
  await expect(alert).toContainText('Der Wissensstand konnte nicht geladen werden')
  await expect(alert).toContainText('Ob sich Quellen widersprechen, ist deshalb offen.')
  await expect(overview).not.toContainText(noConflict)
  await page.unroute(knowledge)
  await alert.getByRole('button', { name: 'Erneut laden' }).click()
  await expect(overview.getByRole('heading', { name: 'Offen 1' })).toBeVisible()
  await expect(alert).toHaveCount(0)

  const changes = /\/versions\/[^/]+\/diff$/
  await page.route(changes, (route) => route.fulfill(broken))
  await sources(page)
    .getByRole('button', { name: /^Aktionen für/ })
    .first()
    .click()
  await sources(page).getByRole('button', { name: 'Änderungen am Wissen' }).click()
  const diff = page.getByRole('region', { name: 'Änderungen am Wissen' })
  await expect(diff.getByRole('alert')).toContainText(
    'Ob sich am Wissen etwas geändert hat, ist offen',
  )
  await page.unroute(changes)
  await diff.getByRole('button', { name: 'Erneut laden' }).click()
  await expect(diff.getByRole('listitem').first()).toBeVisible()
  await expect(diff.getByRole('alert')).toHaveCount(0)
})

for (const [name, reason] of [
  ['!ohne-modell', 'Es ist kein Modell zum Erschließen eingerichtet.'],
  ['!ohne-wissen', 'Dieser Server liefert die Wissensfunktionen nicht.'],
] as const) {
  test(`${name}: Suchen geht, ungeprüft heißt nicht widerspruchsfrei`, async ({ page }) => {
    await login(page)
    await createNotebook(page, `Novara ${name}`)
    await page.getByTestId('upload').setInputFiles(['03', '04'].map((n) => novara(n).path))
    await expect(sources(page).getByText('Durchsuchbar', { exact: true })).toHaveCount(2)
    const answer = await ask(page, 'Welcher Standardpreis gilt 2027?')
    await expect(answer).toContainText('Auf Widersprüche wurde nicht geprüft')
    await expect(answer.getByRole('button', { name: /Vorstandsbeschluss/ }).first()).toBeVisible()
    const overview = await openConflicts(page)
    await expect(overview).toContainText('Auf Widersprüche wird nicht geprüft')
    await expect(overview).toContainText(reason)
    await expect(overview).not.toContainText(noConflict)
  })
}

test('fehlendes Original lädt erneut, eine gelöschte Quelle behält ihren Wortlaut', async ({
  page,
}) => {
  await login(page)
  await createNotebook(page, 'Original fehlt')
  await uploadNovara(page, '03', '04')
  const answer = await ask(page, 'Welcher Standardpreis gilt 2027? !sprachmodell')
  const citation = answer.getByRole('button', { name: /^Beleg 1: Vorstandsbeschluss BR-041/ })
  await expect(citation).toBeVisible()

  const texts = /\/texts\/[^/]+$/
  await page.route(texts, (route) => route.fulfill(broken))
  await citation.click()
  const original = page.getByRole('region', { name: 'Vorstandsbeschluss BR-041' })
  await expect(original.getByRole('alert')).toContainText(
    'Das Original konnte nicht geladen werden.',
  )
  await page.unroute(texts)
  await original.getByRole('button', { name: 'Erneut laden' }).click()
  await expect(original.getByTestId('mark').first()).toBeInViewport()
  await original.getByRole('button', { name: 'Schließen' }).click()

  await answer.getByRole('button', { name: 'Konflikt untersuchen' }).click()
  const inspector = page.getByRole('region', { name: 'Konflikt untersuchen' })
  await expect(inspector).toContainText('54 €')
  await page.getByRole('button', { name: 'Quellen ausklappen' }).click()
  const list = sources(page)
  await list.getByRole('button', { name: 'Aktionen für Vorstandsbeschluss BR-041' }).click()
  await list.getByRole('button', { name: 'Löschen', exact: true }).click()
  await list.getByRole('button', { name: 'Endgültig löschen' }).click()
  await expect(inspector).toContainText('Diesen Konflikt gibt es so nicht mehr.')
  await expect(inspector).toContainText('Das heißt nicht, dass die Frage geklärt ist.')

  await inspector.getByRole('button', { name: 'Zur Unterhaltung' }).click()
  await answer.getByRole('button', { name: /^Beleg 1: .*Quelle gelöscht$/ }).click()
  await expect(original).toContainText('Die Quelle wurde gelöscht.')
  await expect(original).toContainText('54 Euro netto')
})
