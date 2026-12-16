import { expect, type Page, test } from '@playwright/test'
import {
  ask,
  createNotebook,
  login,
  openConflicts,
  sourceItem,
  sources,
  uploadNovara,
  uploadVersion,
} from './app.ts'

test.skip(Boolean(process.env.E2E_BASE_URL), 'braucht den Mock')

const price = 'Welcher Standardpreis gilt 2027 für neue Enterprise-Verträge? !sprachmodell'
const topic = 'Konflikt: Enterprise-Tarif, Standardpreis'
const pane = (page: Page, name: string) => page.getByRole('region', { name, exact: true })

test.beforeEach(async ({ page }, info) => {
  await login(page)
  await createNotebook(page, info.title.slice(0, 50))
})

test('Widerspruch steht in Antwort und Übersicht, Datei 08 löst ihn auf', async ({ page }) => {
  await uploadNovara(page, '01', '02', '03', '04', '05', '06', '07')
  const answer = await ask(page, price)
  const conflict = answer.getByRole('region', { name: topic })
  await expect(conflict).toContainText('Die Quellen widersprechen sich')
  await expect(conflict).toContainText('54 €')
  await expect(conflict).toContainText('62 €')
  await expect(conflict).toContainText('Was zur Klärung fehlt')
  await expect(conflict.getByRole('button', { name: /Vorstandsbeschluss BR-041/ })).toBeVisible()
  await expect(conflict.getByRole('button', { name: /Vorstandsbeschluss BR-042/ })).toBeVisible()

  const overview = await openConflicts(page)
  await expect(overview.getByRole('heading', { name: 'Offen 1' })).toBeVisible()
  await expect(overview).toContainText('7 Fassungen abgeglichen')
  // Der Sonderpreis von Alpenblick und der Preis für 2026 widersprechen dem Standardpreis nicht.
  await expect(overview.getByRole('button', { name: 'Konflikt untersuchen' })).toHaveCount(1)
  await overview.getByRole('button', { name: /^Alle Angaben/ }).click()
  await expect(overview).toContainText('nur Alpenblick Handel GmbH')
  await overview.getByRole('button', { name: 'Zur Unterhaltung' }).click()

  await uploadNovara(page, '08')
  await expect(answer).toContainText('Diese Antwort ist überholt.')
  await expect(conflict).toContainText('Konflikt aufgelöst')
  await expect(conflict).toContainText('Überholt: 54 €')
  await expect(conflict.getByRole('button', { name: /Verbindliche Klarstellung/ })).toBeVisible()
  await openConflicts(page)
  await expect(overview.getByRole('heading', { name: 'Geklärt 1' })).toBeVisible()
  await expect(overview.getByRole('heading', { name: /^Offen/ })).toHaveCount(0)

  const clarification = sources(page).getByRole('checkbox', {
    name: 'Verbindliche Klarstellung durchsuchen',
  })
  await clarification.uncheck()
  await expect(overview.getByRole('heading', { name: 'Offen 1' })).toBeVisible()
  await expect(overview.getByRole('heading', { name: /^Geklärt/ })).toHaveCount(0)
  await overview.getByRole('button', { name: 'Zur Unterhaltung' }).click()
  await expect(conflict).toContainText('Die Quellen widersprechen sich')

  await clarification.check()
  await expect(conflict).toContainText('Konflikt aufgelöst')
})

test('Entscheidung treffen und widerrufen', async ({ page }) => {
  await uploadNovara(page, '03', '04')
  const overview = await openConflicts(page)
  await overview.getByRole('button', { name: 'Konflikt untersuchen' }).click()
  const inspector = pane(page, 'Konflikt untersuchen')
  await expect(inspector).toContainText('keine Stelle, die den Konflikt auflöst')
  const save = inspector.getByRole('button', { name: 'Entscheidung festhalten' })
  await expect(save).toBeDisabled()
  await inspector.getByRole('radio', { name: /^62 € hat Vorrang/ }).check()
  await inspector.getByRole('textbox', { name: 'Begründung' }).fill('Mündlich vom Vorstand.')
  await save.click()

  await expect(inspector).toContainText('Von dir entschieden: Vorrang')
  await expect(inspector).toContainText('62 € hat Vorrang vor 54 €')
  await expect(inspector).toContainText('Mündlich vom Vorstand.')
  await expect(inspector).toContainText('Überholt: 54 €')

  await inspector.getByRole('button', { name: 'Widerrufen' }).click()
  await inspector.getByRole('button', { name: 'Behalten' }).click()
  await expect(inspector).toContainText('Von dir entschieden: Vorrang')
  await inspector.getByRole('button', { name: 'Widerrufen' }).click()
  await inspector.getByRole('button', { name: 'Entscheidung widerrufen' }).click()
  await expect(inspector).toContainText('Die Quellen widersprechen sich')
  await expect(save).toBeVisible()

  await inspector.getByRole('button', { name: 'Zurück' }).click()
  await expect(overview.getByRole('heading', { name: 'Offen 1' })).toBeVisible()
  await overview.getByText('Frühere Entscheidungen (1)').click()
  await expect(overview.getByText(/inzwischen widerrufen/)).toBeVisible()
})

test('alte Entscheidung nach einer neuen Fassung von Hand erneut bestätigen', async ({ page }) => {
  await uploadNovara(page, '03', '04')
  const overview = await openConflicts(page)
  await overview.getByRole('button', { name: 'Konflikt untersuchen' }).click()
  const inspector = pane(page, 'Konflikt untersuchen')
  await inspector.getByRole('radio', { name: /^62 € hat Vorrang/ }).check()
  await inspector.getByRole('textbox', { name: 'Begründung' }).fill('Späterer Beschluss.')
  await inspector.getByRole('button', { name: 'Entscheidung festhalten' }).click()
  await expect(inspector).toContainText('Von dir entschieden: Vorrang')
  await inspector.getByRole('button', { name: 'Zurück' }).click()

  // Die neue Fassung nennt denselben Preis an anderer Stelle: eine neue Angabe, über die niemand entschieden hat.
  await uploadVersion(page, 'Vorstandsbeschluss BR-042', '10', 'Preisrichtlinie v2.0')
  await expect(overview.getByRole('heading', { name: 'Offen 1' })).toBeVisible()
  await overview.getByRole('button', { name: 'Entscheidung prüfen' }).click()

  const review = pane(page, 'Entscheidung prüfen')
  await expect(review).toContainText('Deine Entscheidung wurde nicht übernommen.')
  // Ohne Rollen im Markup: Jede Zeile des Vergleichs ist ein Paar aus bisheriger und heutiger Angabe.
  const pairs = review.locator('.compare .figures')
  await expect(pairs).toHaveCount(2)
  await expect(pairs.nth(0)).toContainText(/Bisher.*62\s€.*Vorstandsbeschluss BR-042/s)
  await expect(pairs.nth(0)).toContainText(/Neu erschlossen.*62\s€.*Preisrichtlinie v2\.0/s)
  await expect(pairs.nth(1)).toContainText(/Bisher.*54\s€.*Unverändert.*54\s€/s)

  // Vorgeschlagen ist die frühere Wahl, gültig wird sie erst mit dem Klick.
  await expect(review.getByRole('radio', { name: /^62 € hat Vorrang/ })).toBeChecked()
  await expect(review.getByRole('textbox', { name: 'Begründung' })).toHaveValue(
    'Späterer Beschluss.',
  )
  await review.getByRole('button', { name: 'Entscheidung erneut bestätigen' }).click()
  await expect(inspector).toContainText('Von dir entschieden: Vorrang')
  await openOverviewAgain(page)
  await expect(overview.getByRole('heading', { name: 'Geklärt 1' })).toBeVisible()
  await expect(overview.getByRole('button', { name: 'Entscheidung prüfen' })).toHaveCount(0)
  await expect(overview.getByText('Frühere Entscheidungen (1)')).toBeVisible()
})

/** Zurück bis zur Unterhaltung und von dort neu in die Übersicht. */
async function openOverviewAgain(page: Page) {
  const chat = page.getByRole('button', { name: 'Zur Unterhaltung' })
  const back = page.getByRole('button', { name: 'Zurück', exact: true })
  while (!(await chat.isVisible())) await back.click()
  await chat.click()
  await openConflicts(page)
}

test('neue Fassungen: 09 ändert nichts am Wissen, 10 den Zeitraum', async ({ page }) => {
  await uploadNovara(page, '02')
  const question = 'Welcher Standardpreis gilt 2026? !sprachmodell'
  const old = await ask(page, question)
  await expect(old.getByRole('button', { name: /Beleg 1: Preisrichtlinie v1\.0/ })).toBeVisible()

  await uploadVersion(page, 'Preisrichtlinie v1.0', '09', 'Preisrichtlinie v1.1')
  const changes = (title: string) =>
    sourceItem(page, title).getByRole('button', { name: 'Änderungen am Wissen' }).first()
  await changes('Preisrichtlinie v1.1').click()
  const diff = pane(page, 'Änderungen am Wissen')
  await expect(diff.getByRole('heading', { name: 'Preisrichtlinie v1.1' })).toBeVisible()
  await expect(diff).toContainText('Am Wissen hat sich nichts geändert.')
  await expect(diff.getByText(/^Unverändert bestätigt/)).toBeVisible()
  await diff.getByRole('button', { name: 'Zur Unterhaltung' }).click()

  await uploadVersion(page, 'Preisrichtlinie v1.1', '10', 'Preisrichtlinie v2.0')
  await changes('Preisrichtlinie v2.0').click()
  await expect(diff.getByRole('heading', { name: 'Preisrichtlinie v2.0' })).toBeVisible()
  const entry = diff.getByRole('listitem').filter({ hasText: 'Enterprise-Tarif, Standardpreis' })
  await expect(entry).toContainText('Geändert, anderer Zeitraum')
  await expect(entry).toContainText('1. Januar bis 31. Dezember 2026')
  await expect(entry).toContainText('1. Januar bis 31. Dezember 2027')
  // Der alte Preis gilt für 2026 weiter und ist deshalb nicht durchgestrichen.
  await expect(entry.locator('s')).toHaveCount(0)
  await expect(entry.getByRole('button', { name: /Preisrichtlinie v1\.1/ })).toBeVisible()
  await expect(entry.getByRole('button', { name: /Preisrichtlinie v2\.0/ })).toBeVisible()
  await expect(
    diff.getByRole('listitem').filter({ hasText: 'Enterprise-Tarif, Mindestlaufzeit' }),
  ).toContainText('Neue Angabe')

  await diff.getByRole('button', { name: 'Frühere Fassung mit durchsuchen' }).click()
  await diff.getByRole('button', { name: 'Zur Unterhaltung' }).click()
  await expect(page.getByText('1 von 1 Quelle, dazu 1 weitere Fassung')).toBeVisible()
  const both = await ask(page, 'Und welcher Standardpreis galt 2026? !sprachmodell')
  await expect(both).toContainText('54 Euro netto')
  await both.getByRole('button', { name: /Beleg 1: Preisrichtlinie v1\.1/ }).click()
  await expect(page.getByRole('heading', { name: 'Preisrichtlinie v1.1' })).toBeVisible()
  // Die erste Antwort zitiert weiter die erste Fassung.
  await expect(old.getByRole('button', { name: /Beleg 1: Preisrichtlinie v1\.0/ })).toBeVisible()
})

test('Nachtrag 11 erhöht Alpenblicks Gesamtkosten von 49 auf 57 Euro', async ({ page }) => {
  await uploadNovara(page, '06')
  const total = 'monatliche Gesamtkosten für Alpenblick im Januar 2027? !sprachmodell'
  const before = await ask(page, `Vorher: ${total}`)
  await expect(before).toContainText('49 Euro netto')
  await uploadNovara(page, '11')
  const after = await ask(page, `Mit Nachtrag: ${total}`)
  await expect(after).toContainText('57 Euro netto')
  await expect(
    after.getByRole('button', { name: /^Beleg \d: Enterprise Service Agreement/ }),
  ).toBeVisible()
  await expect(
    after.getByRole('button', { name: /^Beleg \d: Ergaenzung Servicevereinbarung/ }),
  ).toBeVisible()
})
