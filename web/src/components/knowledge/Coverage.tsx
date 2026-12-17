import type { Coverage } from '../../lib/knowledge.ts'
import { Icon } from '../Icon.tsx'
import { useKnowledgeContext } from './context.ts'

const versions = (n: number) => (n === 1 ? '1 Fassung' : `${n} Fassungen`)

/** Kurzform für Schaltflächen und den Fuß einer Antwort. */
export function coverageText(coverage: Coverage): string {
  switch (coverage.kind) {
    case 'lädt':
      return 'Stand der Konfliktprüfung wird geladen'
    case 'fehler':
      return 'Ob sich Quellen widersprechen, ist gerade nicht abrufbar'
    case 'nicht verfügbar':
      return 'Auf Widersprüche wurde nicht geprüft'
    case 'ohne Quellen':
      return 'Keine durchsuchbare Quelle ausgewählt'
    case 'läuft':
    case 'lückenhaft':
      return `Noch nicht vollständig abgeglichen, ${coverage.open} von ${versions(coverage.total)} offen`
    case 'vollständig':
      return 'Kein Widerspruch bekannt'
  }
}

/** Sagt immer dazu, wie viel geprüft ist. Nur bei `vollständig` darf „kein Widerspruch bekannt“ stehen. */
export function CoverageNote({ conflicts }: { conflicts: number }) {
  const { coverage, knowledge } = useKnowledgeContext()
  switch (coverage.kind) {
    case 'lädt':
      return (
        <p className="coverage" aria-busy="true">
          Konflikte werden geladen …
        </p>
      )
    case 'fehler':
      return (
        <div className="coverage coverage-failed" role="alert">
          <Icon name="warn" />
          <div>
            <p className="search-title">Der Wissensstand konnte nicht geladen werden</p>
            <p>
              {coverage.message}{' '}
              {knowledge.view
                ? 'Gezeigt wird der letzte bekannte Stand.'
                : 'Ob sich Quellen widersprechen, ist deshalb offen.'}
            </p>
            <button type="button" className="button small" onClick={() => void knowledge.reload()}>
              Erneut laden
            </button>
          </div>
        </div>
      )
    case 'nicht verfügbar':
      // Frühere Ergebnisse bleiben stehen. Offen ist dann nur, was seitdem dazugekommen ist.
      if (knowledge.view && knowledge.view.conflicts.length > 0)
        return (
          <div className="coverage coverage-unknown">
            <Icon name="empty" />
            <div>
              <p className="search-title">Neue Quellen werden gerade nicht geprüft</p>
              <p>
                Die Konflikte unten stammen aus einer früheren Prüfung. Für weitere fehlt ein Modell
                zum Erschließen. Suchen und Fragen geht trotzdem.
              </p>
            </div>
          </div>
        )
      return (
        <div className="coverage coverage-unknown">
          <Icon name="empty" />
          <div>
            <p className="search-title">Auf Widersprüche wird nicht geprüft</p>
            <p>
              {knowledge.unsupported
                ? 'Dieser Server liefert die Wissensfunktionen nicht.'
                : 'Es ist kein Modell zum Erschließen eingerichtet.'}{' '}
              Ob sich deine Quellen widersprechen, ist deshalb unbekannt. Suchen und Fragen geht
              trotzdem.
            </p>
          </div>
        </div>
      )
    case 'ohne Quellen':
      return (
        <div className="coverage coverage-unknown">
          <Icon name="empty" />
          <div>
            <p className="search-title">Nichts zu vergleichen</p>
            <p>Verglichen werden die Fassungen, die in den Quellen ausgewählt sind.</p>
          </div>
        </div>
      )
    case 'läuft':
    case 'lückenhaft':
      return (
        <div className="coverage coverage-partial">
          <Icon name="partial" />
          <div>
            <p className="search-title">
              {coverage.total - coverage.open} von {versions(coverage.total)} abgeglichen
            </p>
            <p>
              {coverage.kind === 'läuft' ? 'Der Abgleich läuft noch. ' : ''}
              {coverage.failed > 0 &&
                `Bei ${versions(coverage.failed)} ist er gescheitert, in den Quellen kannst du ihn wiederholen. `}
              {conflicts === 0
                ? 'Bisher wurde kein Widerspruch gefunden, es können aber welche dazukommen.'
                : 'Es können weitere Widersprüche dazukommen.'}
            </p>
          </div>
        </div>
      )
    case 'vollständig':
      return (
        <p className="coverage muted">
          {conflicts === 0 && <strong>Kein Widerspruch bekannt. </strong>}
          {versions(coverage.total)} abgeglichen. Das heißt nicht, dass jede Angabe stimmt: Geprüft
          wird nur, ob sich die Quellen untereinander widersprechen.
        </p>
      )
  }
}
