import { expect, test } from '@playwright/test'
import { ask, createNotebook, login, question, sources, upload } from './app.ts'

test.skip(Boolean(process.env.E2E_BASE_URL), 'braucht den Mock')

test('Sammelauswahl, Belegliste, Kopieren und Sprung zur letzten Frage', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await login(page)
  await createNotebook(page, 'Bedienung')
  const long = 'Der Urlaub beträgt 28 Arbeitstage und wird im Personalportal beantragt, '.repeat(6)
  for (const name of ['ordnung.md', 'nachtrag.md', 'aushang.txt'])
    await upload(page, name, `# Urlaub in ${name}\n\n${long}`)

  const all = sources(page).getByRole('checkbox', { name: 'Alle Quellen' })
  await expect(all).toBeChecked()
  await all.click()
  await expect(sources(page).getByRole('checkbox', { checked: true })).toHaveCount(0)
  await expect(page.getByText('Keine durchsuchbare Quelle ausgewählt')).toBeVisible()
  await sources(page).getByRole('checkbox', { name: 'nachtrag durchsuchen' }).check()
  await expect(all).toBeChecked({ indeterminate: true })
  await all.click()
  await expect(page.getByText('3 Quellen ausgewählt')).toBeVisible()

  const answer = await ask(page, 'Urlaub !sprachmodell')
  await expect(answer.getByRole('list', { name: 'Belege' })).toContainText('28 Arbeitstage')
  await answer.getByRole('button', { name: 'Mit Belegen kopieren' }).click()
  await expect(answer.getByText('Kopiert')).toBeVisible()
  expect(await page.evaluate<string>('navigator.clipboard.readText()')).toContain('Belege:\n[1] ')

  // Der Wortlaut steht in einer Zeile und darf die Antwort nicht breiter machen als ihre Spalte.
  const overflow = () =>
    page
      .locator('.chat .pane-scroll')
      .evaluate((element) => element.scrollWidth - element.clientWidth)
  expect(await overflow()).toBe(0)
  await page.setViewportSize({ width: 390, height: 600 })
  expect(await overflow()).toBe(0)

  await page.setViewportSize({ width: 1360, height: 600 })
  const last = await ask(page, 'Arbeitstage !sprachmodell !gestaltet')
  await expect(last.getByText(/^Unvollständig/)).toBeAttached()
  await page.locator('.chat .pane-scroll').evaluate((element) => element.scrollTo(0, 0))
  const jump = page.getByRole('button', { name: 'Zur letzten Frage' })
  await jump.click()
  await expect(last.getByRole('heading', { name: /Arbeitstage/ })).toBeInViewport()
  await expect(jump).toHaveCount(0)
  await expect(question(page)).toBeVisible()
})
