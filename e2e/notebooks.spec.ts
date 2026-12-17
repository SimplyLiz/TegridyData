import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import {
  ask,
  createNotebook,
  deleteNotebook,
  login,
  menu,
  question,
  sources,
  switchTo,
  upload,
} from './app.ts'

const run = randomUUID().slice(0, 8)
const [a, b] = [`Alpha ${run}`, `Beta ${run}`]

test('anlegen, umbenennen, löschen und per Adresse öffnen', async ({ page }) => {
  await login(page)
  const first = new URL(page.url()).pathname
  expect(first).toMatch(/^\/n\/./)

  await createNotebook(page, a)
  await expect(menu(page)).toBeFocused()
  const pathA = new URL(page.url()).pathname
  expect(pathA).not.toBe(first)
  await createNotebook(page, b)

  await menu(page).click()
  await page.getByRole('button', { name: 'Umbenennen' }).click()
  const name = page.getByLabel('Neuer Name')
  await expect(name).toBeFocused()
  await name.fill(`${b} neu`)
  await page.keyboard.press('Enter')
  await expect(menu(page)).toHaveText(`Notebook: ${b} neu`)
  await page.reload()
  await expect(menu(page)).toHaveText(`Notebook: ${b} neu`)

  await page.goBack()
  await expect(menu(page)).toHaveText(`Notebook: ${a}`)
  await page.goForward()
  await expect(menu(page)).toHaveText(`Notebook: ${b} neu`)

  await menu(page).click()
  await page.getByRole('button', { name: 'Löschen', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Behalten' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu(page)).toBeFocused()
  await deleteNotebook(page)
  await expect(menu(page)).not.toHaveText(`Notebook: ${b} neu`)
  await expect(menu(page)).toBeFocused()

  await page.goto(pathA)
  await expect(menu(page)).toHaveText(`Notebook: ${a}`)
  await deleteNotebook(page)
  await expect(menu(page)).not.toHaveText(`Notebook: ${a}`)
  await page.goto(pathA)
  await expect(page.getByRole('alert')).toContainText('Das gesuchte Notebook gibt es nicht')
  await expect(page).toHaveURL(first)
})

test('das letzte Notebook lässt sich nicht löschen', async ({ page }) => {
  await page.route('**/api/notebooks', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: ((await response.json()) as unknown[]).slice(0, 1) })
  })
  await login(page)
  await menu(page).click()
  const remove = page.getByRole('button', { name: 'Löschen', exact: true })
  await expect(remove).toHaveAttribute('aria-disabled', 'true')
  await expect(remove).toHaveAccessibleDescription('Das letzte Notebook lässt sich nicht löschen.')
  await remove.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Endgültig löschen' })).toHaveCount(0)
})

test('nichts aus einem Notebook taucht im anderen auf', async ({ page }) => {
  await login(page)
  await createNotebook(page, b)
  await createNotebook(page, a)
  await upload(page, `miete-${run}.txt`, `Die Miete für Halle ${run} beträgt 900 € im Monat.`)

  // Beleg offen, Entwurf im Feld, Antwort und Upload laufen: so wird gewechselt.
  const done = await ask(page, `Wie hoch ist die Miete ${run}?`)
  await done
    .getByRole('button', { name: new RegExp(`miete-${run}`) })
    .first()
    .click()
  await expect(page.getByTestId('mark')).toContainText('900 €')
  const asked = `Was kostet die Miete ${run}? !langsam`
  const slow = await ask(page, asked)
  // Nur der Mock kennt !langsam; der echte Server ist hier schon fertig.
  if (!process.env.E2E_BASE_URL) {
    await expect(slow.getByText('Vorläufig, noch ungeprüft')).toBeVisible()
  }
  await question(page).fill('Entwurf für Alpha')
  let release = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/sources', async (route) => {
    await held
    await route.continue()
  })
  await page.getByTestId('upload').setInputFiles({
    name: `nachzug-${run}.txt`,
    mimeType: 'text/plain',
    buffer: Buffer.from(`Nachzug ${run}`),
  })
  await expect(sources(page).getByText('Wird hochgeladen …')).toBeVisible()

  await switchTo(page, b)
  const clean = async () => {
    await expect(page.getByRole('article')).toHaveCount(0)
    await expect(page.locator('.evidence')).toHaveCount(0)
    await expect(sources(page).getByRole('listitem')).toHaveCount(0)
    await expect(question(page)).toHaveValue('')
  }
  await clean()
  const finished = page.waitForResponse((response) => response.url().endsWith('/sources'))
  release()
  await finished
  await question(page).fill('Entwurf für Beta')
  // Solange läuft die Antwort in Alpha zu Ende.
  await page.waitForTimeout(6000)
  await expect(question(page)).toHaveValue('Entwurf für Beta')
  await question(page).fill('')
  await clean()

  await switchTo(page, a)
  await expect(question(page)).toHaveValue('Entwurf für Alpha')
  await expect(slow.getByText(/^Fertig/)).toBeVisible()
  await expect(slow).toContainText('900 €')
  await expect(page.locator('.evidence')).toHaveCount(0)
  await expect(sources(page).getByRole('checkbox', { name: /nachzug/ })).toBeChecked()

  await deleteNotebook(page)
  await expect(menu(page)).not.toHaveText(`Notebook: ${a}`)
  await switchTo(page, b)
  await deleteNotebook(page)
})
