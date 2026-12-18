import { type ReactNode, useEffect, useState } from 'react'
import type { DataFlow, LegalView, Operator } from '../../../src/shared/api.ts'
import { api, messageOf } from '../api.ts'
import type { Navigate } from '../hooks/usePath.ts'
import { appName } from '../lib/app.ts'
import { PathLink } from './PathLink.tsx'

type Page = 'impressum' | 'datenschutz'

/** Die beiden Seiten sind ohne Sitzung offen und haben feste Adressen. */
export function legalPage(path: string): Page | null {
  const match = /^\/(impressum|datenschutz)\/?$/.exec(path)
  return match ? (match[1] as Page) : null
}

const TITLES: Record<Page, string> = { impressum: 'Impressum', datenschutz: 'Datenschutzerklärung' }

/** Zwei unauffällige Links, auf dem Anmeldebild und in der Kopfzeile der App. */
export function LegalLinks({ className, navigate }: { className: string; navigate: Navigate }) {
  return (
    <nav className={className} aria-label="Rechtliches">
      {(['impressum', 'datenschutz'] as const).map((page) => (
        <PathLink
          key={page}
          href={`/${page}`}
          className="topbar-link"
          onOpen={() => navigate(`/${page}`)}
        >
          {page === 'impressum' ? 'Impressum' : 'Datenschutz'}
        </PathLink>
      ))}
    </nav>
  )
}

export function Legal({ page, navigate }: { page: Page; navigate: Navigate }) {
  const [view, setView] = useState<LegalView | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    document.title = `${TITLES[page]} – ${appName}`
    return () => {
      document.title = appName
    }
  }, [page])
  useEffect(() => {
    api.legal().then(setView, (reason) => setError(messageOf(reason)))
  }, [])

  return (
    <main className="legal">
      <PathLink href="/" className="admin-back" onOpen={() => navigate('/')}>
        Zurück zu {appName}
      </PathLink>
      {error && <p role="alert">{error}</p>}
      {!view && !error && <p aria-busy="true">Lädt …</p>}
      {view && page === 'impressum' && <Imprint operator={view.operator} />}
      {view && page === 'datenschutz' && <Privacy view={view} />}
    </main>
  )
}

const NOT_SET =
  'Der Betreiber hat für diese Instanz keine Angaben hinterlegt; das ist bei einem lokalen Lauf zu erwarten.'

function Contact({ operator }: { operator: Operator }) {
  return (
    <p className="legal-block">
      {operator.name}
      {'\n'}
      {operator.address}
      {'\n'}
      E-Mail: <a href={`mailto:${operator.email}`}>{operator.email}</a>
    </p>
  )
}

function Imprint({ operator }: { operator: Operator | null }) {
  return (
    <article>
      <h1>Impressum</h1>
      {operator ? (
        <>
          <h2>Offenlegung gemäß § 25 Mediengesetz, Angaben gemäß § 5 E-Commerce-Gesetz</h2>
          <Contact operator={operator} />
          <p>
            {appName} ist ein privates, nicht kommerzielles Demonstrationsprojekt. Konten gibt es
            nur auf Einladung.
          </p>
        </>
      ) : (
        <p>{NOT_SET}</p>
      )}
    </article>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2>{title}</h2>
      {children}
    </section>
  )
}

/** Wer wirklich Daten bekommt, folgt aus den eingestellten Modellen, nicht aus einer Absicht. */
function Recipients({ flow }: { flow: DataFlow }) {
  const openai = flow.search === 'openai'
  const anthropic = flow.answers === 'anthropic' || flow.knowledge === 'anthropic'
  if (!openai && !anthropic) {
    return <p>Es verlassen keine Inhalte den Server dieser Anwendung.</p>
  }
  return (
    <>
      <ul>
        {openai && (
          <li>
            OpenAI (api.openai.com): Textstellen hochgeladener Dokumente und der Text Ihrer Fragen,
            für die Suche.
          </li>
        )}
        {anthropic && (
          <li>
            Anthropic (api.anthropic.com): Ihre Fragen, der Chatverlauf und gefundene Textstellen
            {flow.knowledge === 'anthropic' && ', für die Wissensebene auch ganze Dokumente'}.
          </li>
        )}
      </ul>
      <p>
        Ihr Kontoname und andere Kennungen werden nicht mitgeschickt. Die genannten Anbieter sitzen
        in den USA. Die Übermittlung stützt sich auf deren Auftragsverarbeitungsbedingungen mit den
        EU-Standardvertragsklauseln (Art. 46 Abs. 2 lit. c DSGVO).
      </p>
    </>
  )
}

function Privacy({ view: { operator, dataFlow } }: { view: LegalView }) {
  return (
    <article>
      <h1>Datenschutzerklärung</h1>
      <p className="muted">Stand: Dezember 2026</p>

      <Section title="Verantwortliche">
        {operator ? <Contact operator={operator} /> : <p>{NOT_SET}</p>}
        <p>
          {appName} ist ein privates, nicht kommerzielles Demonstrationsprojekt. Konten gibt es nur
          auf Einladung.
        </p>
      </Section>

      <Section title="Hosting und Zugriffsdaten">
        {operator && (
          <p>
            Die Anwendung läuft bei diesem Hoster, der die Daten in unserem Auftrag verarbeitet
            (Auftragsverarbeiter):
            <span className="legal-block">{operator.hoster}</span>
          </p>
        )}
        <p>
          Der Reverse Proxy und die Anwendung sehen bei jeder Anfrage Ihre IP-Adresse. Die Anwendung
          schreibt kein Zugriffsprotokoll. Um Anmeldeversuche zu begrenzen, hält sie IP-Adressen bis
          zu 15 Minuten nur im Arbeitsspeicher (Art. 6 Abs. 1 lit. f DSGVO, Sicherheit des
          Dienstes).
        </p>
      </Section>

      <Section title="Konto">
        <p>
          Gespeichert werden Ihr Anmeldename, ein Passwort-Hash (scrypt), ob Sie Administrator sind,
          und der Zeitpunkt der Anlage. Eine E-Mail-Adresse wird nicht gespeichert. Konten legt der
          Betreiber auf Einladung an; eine Selbstregistrierung gibt es nicht. Rechtsgrundlage ist
          Art. 6 Abs. 1 lit. b DSGVO.
        </p>
      </Section>

      <Section title="Cookies und Speicher im Browser">
        <ul>
          <li>
            <code>ancs_session</code>: Cookie für die Anmeldung, nur für den Server lesbar
            (HttpOnly), 30 Tage gültig, wird beim Abmelden gelöscht.
          </li>
          <li>
            <code>ancs_admin</code>: Cookie nur für Administratoren, 1 Stunde gültig.
          </li>
          <li>
            <code>spalten</code> (localStorage): Ihre Spaltenaufteilung.
          </li>
          <li>
            <code>entwuerfe-chats</code> (sessionStorage): nicht abgeschickte Entwürfe, weg, sobald
            Sie den Tab schließen.
          </li>
        </ul>
        <p>
          Alle sind technisch notwendig (§ 165 Abs. 3 TKG 2021). Deshalb gibt es kein
          Einwilligungsbanner. Es gibt kein Tracking, keine Analyse und keine Inhalte von
          Drittanbietern.
        </p>
      </Section>

      <Section title="Ihre Inhalte">
        <p>
          Hochgeladene Dateien (Original, extrahierter Text, Textstellen und daraus abgeleitete
          Aussagen) sowie Ihre Fragen und die Antworten werden je Konto gespeichert und sind nur für
          dieses Konto sichtbar. Notebooks, Quellen und Chats löschen Sie selbst. Löschen Sie eine
          Quelle, bleiben ihr Titel und Textstellen, die schon in Antworten und Entscheidungen
          zitiert sind, bis Sie den Chat oder das Notebook löschen.
        </p>
        <p>
          Dies ist eine Demo: Laden Sie bitte keine vertraulichen Dokumente und keine
          personenbezogenen Daten Dritter hoch.
        </p>
      </Section>

      <Section title="Empfänger außerhalb des Servers">
        <Recipients flow={dataFlow} />
      </Section>

      <Section title="Nutzung und Kosten">
        <p>
          Je Konto werden Zeitpunkt, Zweck, Modell und Kosten jedes Aufrufs eines Sprachmodells
          erfasst, um Ausgabengrenzen durchzusetzen.
        </p>
      </Section>

      <Section title="Speicherdauer">
        <p>
          Bis Sie die Inhalte löschen oder den Betreiber per E-Mail an die oben genannte Adresse
          bitten, das Konto zu löschen, spätestens bei der Abschaltung der Demo. Abgelaufene
          Sitzungen werden entfernt.
        </p>
      </Section>

      <Section title="Ihre Rechte">
        <p>
          Sie haben das Recht auf Auskunft, Berichtigung, Löschung, Einschränkung der Verarbeitung,
          Datenübertragbarkeit und Widerspruch (Art. 15 bis 21 DSGVO). Sie können sich bei einer
          Datenschutz-Aufsichtsbehörde beschweren, in Österreich bei der Datenschutzbehörde,
          dsb.gv.at (Art. 77 DSGVO). Eine automatisierte Entscheidungsfindung findet nicht statt.
        </p>
        {operator ? (
          <p>
            Wenden Sie sich dafür an <a href={`mailto:${operator.email}`}>{operator.email}</a>.
          </p>
        ) : (
          <p>{NOT_SET}</p>
        )}
      </Section>
    </article>
  )
}
