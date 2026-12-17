import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { ask, chatMenu, createNotebook, deleteNotebook, login, question, upload } from './app.ts'

const run = randomUUID().slice(0, 8)

test('mehrere Chats in einem Notebook', async ({ page }) => {
  await login(page)
  await createNotebook(page, `Chats ${run}`)
  await expect(chatMenu(page)).toHaveText('Chat: Neuer Chat')
  await upload(page, `miete-${run}.txt`, `Die Miete für Halle ${run} beträgt 900 € im Monat.`)
  const add = page.getByRole('button', { name: 'Neuer Chat', exact: true })

  // Ein leerer Chat wird wiederverwendet.
  const firstPath = new URL(page.url()).pathname
  expect(firstPath).toMatch(/^\/n\/[^/]+\/c\/[^/]+$/)
  await add.click()
  await expect(question(page)).toBeFocused()
  expect(new URL(page.url()).pathname).toBe(firstPath)

  const one = `Wie hoch ist die Miete ${run}?`
  const done = await ask(page, one)
  await expect(done.getByText(/^Fertig/)).toBeVisible()
  await expect(chatMenu(page)).toHaveText(`Chat: ${one}`)
  await done
    .getByRole('button', { name: new RegExp(`miete-${run}`) })
    .first()
    .click()
  await expect(page.locator('.evidence')).toBeVisible()
  const slow = await ask(page, `Und im Jahr ${run}? !langsam`)
  await question(page).fill('Entwurf Eins')

  // Die laufende Antwort gehört dem ersten Chat und läuft dort weiter.
  await add.click()
  await expect(question(page)).toBeFocused()
  await expect(question(page)).toHaveValue('')
  await expect(page.getByRole('article')).toHaveCount(0)
  await expect(page.locator('.evidence')).toHaveCount(0)
  if (!process.env.E2E_BASE_URL) {
    await chatMenu(page).click()
    await expect(page.getByRole('link', { name: one })).toContainText('antwortet …')
    await page.keyboard.press('Escape')
  }
  const two = `Welche Halle ${run}?`
  const other = await ask(page, two)
  await expect(other.getByText(/^Fertig/)).toBeVisible()
  await expect(page.getByRole('article')).toHaveCount(1)

  await page.goBack()
  await expect(chatMenu(page)).toHaveText(`Chat: ${one}`)
  await expect(question(page)).toHaveValue('Entwurf Eins')
  await expect(slow.getByText(/^Fertig/)).toBeVisible()
  await expect(page.getByRole('article')).toHaveCount(2)
  await page.reload()
  await expect(page.getByRole('article')).toHaveCount(2)

  await chatMenu(page).click()
  await page.getByRole('button', { name: 'Umbenennen' }).click()
  await page.getByLabel('Neuer Name').fill('Mietfragen')
  await page.keyboard.press('Enter')
  await expect(chatMenu(page)).toHaveText('Chat: Mietfragen')
  await expect(chatMenu(page)).toBeFocused()

  const remove = async () => {
    await chatMenu(page).click()
    await page.getByRole('button', { name: 'Löschen', exact: true }).click()
    await page.getByRole('button', { name: 'Endgültig löschen' }).click()
  }
  await remove()
  await expect(chatMenu(page)).toHaveText(`Chat: ${two}`)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await remove()
  await expect(chatMenu(page)).toHaveText('Chat: Neuer Chat')
  await expect(page.getByRole('article')).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)

  await page.goto(firstPath)
  await expect(page.getByRole('alert')).toContainText('Den gesuchten Chat gibt es nicht')
  await deleteNotebook(page)
})
