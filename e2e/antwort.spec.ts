import { expect, test } from '@playwright/test'
import { ask, createNotebook, login, upload } from './app.ts'

// `!sprachmodell` und `!gestaltet` versteht nur der Mock.
test.skip(Boolean(process.env.E2E_BASE_URL), 'braucht den Mock')

test('eine formulierte Antwort ist gestaltet und ihre Belege lassen sich öffnen', async ({
  page,
}) => {
  await login(page)
  await createNotebook(page, 'Gestaltete Antwort')
  await upload(
    page,
    'preise.md',
    '# Norvelt Monitor\n\n**Stand:** 2026\n\n- Der Standardtarif kostet 62 € netto.\n- Die SMS ist enthalten.',
  )
  const verbatim = await ask(page, 'Was kostet der Standardtarif?')
  await expect(verbatim.locator('.verbatim').first()).toBeVisible()
  await expect(verbatim).not.toContainText('**')

  const answer = await ask(page, 'Standardtarif !sprachmodell !gestaltet')
  await expect(answer.getByText(/^Unvollständig/)).toBeVisible()
  await expect(answer.getByRole('heading', { name: 'Kurz gesagt' })).toBeVisible()
  await expect(answer).toContainText('Mitarbeiter*innen und Kolleg*innen')
  await expect(answer).not.toContainText('**')
  const row = answer.getByRole('row', { name: /Standard/ })
  await row.getByRole('button', { name: /^Beleg 1/ }).click()
  await expect(page.getByTestId('mark').first()).toBeInViewport()
  if (process.env.SHOTS) {
    await page.screenshot({ path: `${process.env.SHOTS}/hell.png` })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.getByRole('button', { name: 'Schließen' }).click()
    await page.screenshot({ path: `${process.env.SHOTS}/dunkel.png` })
    await verbatim.scrollIntoViewIfNeeded()
    await page.setViewportSize({ width: 390, height: 1100 })
    await page.screenshot({ path: `${process.env.SHOTS}/schmal.png` })
  }
})
