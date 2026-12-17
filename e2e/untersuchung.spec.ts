import { expect, type Page, test } from '@playwright/test'
import { createNotebook, login, openConflicts, sources, uploadNovara } from './app.ts'

test.skip(Boolean(process.env.E2E_BASE_URL), 'braucht den Mock')

const investigation = (page: Page) =>
  page.getByRole('region', { name: 'Konflikt untersuchen', exact: true })
const thread = (page: Page) => page.locator('.thread-line path').first()

test.beforeEach(async ({ page }, info) => {
  await login(page)
  await createNotebook(page, info.title.slice(0, 50))
})

async function investigate(page: Page, button: 'Konflikt untersuchen' | 'Ansehen') {
  const overview = await openConflicts(page)
  await overview.getByRole('button', { name: button, exact: true }).click()
  return investigation(page)
}

test('aufgelöst: Ergebnis zuerst, Belegkarte führt zur Stelle', async ({ page }) => {
  await uploadNovara(page, '03', '04', '08')
  const view = await investigate(page, 'Ansehen')
  const sides = view.locator('.side')
  await expect(sides.nth(0)).toContainText('Überholt: 54 €')
  await expect(sides.nth(1)).toContainText(/Maßgeblich.*62\s€/s)
  await expect(view).toContainText(/62\s€ hat Vorrang vor 54\s€\./)
  await expect(view.getByRole('region', { name: 'Ursprüngliche Aussage' })).toBeVisible()

  const proof = view.getByRole('region', { name: 'Beleg der Auflösung' })
  await proof.getByRole('button', { name: /^Original öffnen: Verbindliche Klarstellung/ }).click()
  await expect(page.locator('.evidence [data-thread-end]').first()).toBeInViewport()
  await expect(proof.locator('[data-thread-start]')).toBeInViewport()
  await expect(thread(page)).toHaveAttribute('d', /^M/)

  // Der Verweis im Vergleich wählt dieselbe Karte, an der auch der Faden beginnt.
  await sides
    .nth(0)
    .getByRole('button', { name: /Vorstandsbeschluss BR-041/ })
    .click()
  const original = view.getByRole('region', { name: 'Ursprüngliche Aussage' })
  await expect(original.locator('[data-thread-start]')).toBeInViewport()
  await expect(proof.locator('[data-thread-start]')).toHaveCount(0)

  const context = original.getByRole('button', { name: 'Kontext' })
  await context.click()
  await expect(context).toHaveAttribute('aria-expanded', 'true')
  await expect(original.locator('.excerpt mark')).toContainText('54 Euro')
})

test('offen: beide Aussagen gleichwertig, Quellen kommen danach zurück', async ({ page }) => {
  await uploadNovara(page, '03', '04')
  const view = await investigate(page, 'Konflikt untersuchen')
  await expect(view.locator('.side')).toHaveCount(2)
  await expect(view.locator('.side[data-outcome]')).toHaveCount(0)
  await expect(view.locator('s')).toHaveCount(0)
  await expect(view).not.toContainText('Maßgeblich')

  await expect(sources(page)).toBeHidden()
  await page.getByRole('button', { name: 'Quellen ausklappen' }).click()
  await expect(sources(page)).toBeVisible()
  await view.getByRole('button', { name: 'Zurück' }).click()
  await expect(sources(page)).toBeVisible()

  // Wer die Quellen selbst eingeklappt hat, findet sie auch danach eingeklappt.
  await page.getByRole('button', { name: 'Quellen einklappen' }).click()
  await page.getByRole('button', { name: 'Konflikt untersuchen', exact: true }).click()
  await view.getByRole('button', { name: 'Zurück' }).click()
  await expect(sources(page)).toBeHidden()
})

test('schmal: Aussagen untereinander, Beleg öffnet das ganze Fenster', async ({ page }) => {
  await uploadNovara(page, '03', '04')
  await page.setViewportSize({ width: 390, height: 844 })
  const tab = page.getByRole('navigation', { name: 'Bereiche' }).getByRole('button', {
    name: /^Konflikte/,
  })
  await expect(tab).toHaveText('Konflikte1 offen')
  await tab.click()
  await page.getByRole('button', { name: 'Konflikt untersuchen', exact: true }).click()
  const view = investigation(page)
  const [first, second] = await Promise.all(
    [0, 1].map((index) => view.locator('.side').nth(index).boundingBox()),
  )
  expect(second?.y).toBeGreaterThan(first?.y ?? Number.POSITIVE_INFINITY)
  const overflow = await view
    .locator('.pane-scroll')
    .evaluate((pane) => pane.scrollWidth - pane.clientWidth)
  expect(overflow).toBe(0)
  await view.locator('.passage-open').first().click()
  const original = page.getByRole('region', { name: 'Vorstandsbeschluss BR-041' })
  await expect(original.getByTestId('mark').first()).toBeInViewport()
  await expect(view).toBeHidden()
  await original.getByRole('button', { name: 'Schließen' }).click()
  await expect(view).toBeVisible()
})
