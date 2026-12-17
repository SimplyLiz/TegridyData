/** Nummerierte Migrationen: Eintrag i hebt `user_version` von i auf i + 1. Alte Einträge nie ändern. */
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE notebook (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0
  ) STRICT;

  CREATE TABLE source (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    notebook_id TEXT NOT NULL REFERENCES notebook(id) ON DELETE CASCADE,
    title TEXT NOT NULL
  ) STRICT;
  CREATE INDEX source_notebook ON source(notebook_id);

  CREATE TABLE source_version (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    source_id TEXT NOT NULL REFERENCES source(id) ON DELETE CASCADE,
    -- SHA-256 des Originals, zugleich Name der Datei im Datenordner
    hash TEXT NOT NULL,
    file_name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('txt', 'pdf')),
    selected INTEGER NOT NULL DEFAULT 0 CHECK (selected IN (0, 1)),
    created_at TEXT NOT NULL,
    UNIQUE (source_id, hash)
  ) STRICT;
  CREATE INDEX source_version_hash ON source_version(hash);

  CREATE TABLE document_text (
    id TEXT PRIMARY KEY,
    version_id TEXT NOT NULL REFERENCES source_version(id) ON DELETE CASCADE,
    parser TEXT NOT NULL,
    text TEXT NOT NULL,
    boxes TEXT NOT NULL,
    pages TEXT NOT NULL,
    pages_without_text TEXT NOT NULL,
    UNIQUE (version_id, parser)
  ) STRICT;
  CREATE TRIGGER document_text_unveraenderlich BEFORE UPDATE ON document_text
  BEGIN SELECT RAISE(ABORT, 'document_text ist unveränderlich'); END;

  CREATE TABLE import_run (
    version_id TEXT PRIMARY KEY REFERENCES source_version(id) ON DELETE CASCADE,
    step TEXT NOT NULL CHECK (step IN ('registrieren', 'lesen', 'zerlegen', 'indexieren')),
    status TEXT NOT NULL CHECK (status IN ('wartet', 'laeuft', 'durchsuchbar', 'fehler')),
    done INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    retryable INTEGER NOT NULL DEFAULT 0 CHECK (retryable IN (0, 1)),
    parser TEXT,
    model TEXT,
    -- 1, sobald die Fassung einmal durchsuchbar war. Nur der erste Abschluss ändert die Auswahl.
    published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0, 1))
  ) STRICT;

  CREATE TABLE passage (
    id TEXT PRIMARY KEY,
    document_text_id TEXT NOT NULL REFERENCES document_text(id) ON DELETE CASCADE,
    start INTEGER NOT NULL,
    "end" INTEGER NOT NULL,
    page INTEGER,
    headings TEXT NOT NULL,
    hash TEXT NOT NULL,
    embedding BLOB,
    model TEXT,
    dimension INTEGER,
    CHECK ((embedding IS NULL) = (model IS NULL) AND (embedding IS NULL) = (dimension IS NULL))
  ) STRICT;
  CREATE INDEX passage_document_text ON passage(document_text_id);

  -- Frage und Antwort stehen in einer Zeile: Es gibt keine Frage ohne Antwortzustand.
  CREATE TABLE message (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    notebook_id TEXT NOT NULL REFERENCES notebook(id) ON DELETE CASCADE,
    question TEXT NOT NULL,
    segments TEXT NOT NULL DEFAULT '[]',
    search_status TEXT NOT NULL CHECK (search_status IN ('ok', 'teilweise', 'leer', 'fehler')),
    status TEXT NOT NULL
      CHECK (status IN ('wird_erzeugt', 'wird_geprueft', 'fertig', 'unvollstaendig')),
    error TEXT,
    model TEXT NOT NULL,
    revision INTEGER NOT NULL,
    versions TEXT NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX message_notebook ON message(notebook_id);

  CREATE TABLE citation (
    id TEXT PRIMARY KEY,
    message_id TEXT NOT NULL REFERENCES message(id) ON DELETE CASCADE,
    segment INTEGER NOT NULL,
    position INTEGER NOT NULL,
    -- NULL heißt: Quelle gelöscht. Titel und Wortlaut bleiben erhalten.
    document_text_id TEXT REFERENCES document_text(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    start INTEGER NOT NULL,
    "end" INTEGER NOT NULL,
    quoted TEXT NOT NULL,
    page INTEGER
  ) STRICT;
  CREATE INDEX citation_message ON citation(message_id);
  CREATE INDEX citation_document_text ON citation(document_text_id);

  CREATE TABLE session (
    token_hash TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
  ) STRICT;
  `,
  // SQLite kann CHECK nicht ändern, deshalb neu anlegen. Fremdschlüssel sind beim Migrieren aus.
  `
  CREATE TABLE source_version_neu (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    source_id TEXT NOT NULL REFERENCES source(id) ON DELETE CASCADE,
    hash TEXT NOT NULL,
    file_name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('txt', 'md', 'docx', 'pdf')),
    selected INTEGER NOT NULL DEFAULT 0 CHECK (selected IN (0, 1)),
    created_at TEXT NOT NULL,
    UNIQUE (source_id, hash)
  ) STRICT;
  INSERT INTO source_version_neu SELECT * FROM source_version;
  DROP TABLE source_version;
  ALTER TABLE source_version_neu RENAME TO source_version;
  CREATE INDEX source_version_hash ON source_version(hash);

  -- Offener Vorschlag „neue Fassung von“; NULL heißt: keiner oder entschieden.
  ALTER TABLE source ADD COLUMN suggested_id TEXT REFERENCES source(id) ON DELETE SET NULL;
  ALTER TABLE source ADD COLUMN suggested_reason TEXT CHECK (suggested_reason IN ('name', 'inhalt'));
  `,
  // `seq` statt der versteckten rowid: Nur ein echter Schlüssel bleibt bei VACUUM gleich.
  // Den Index füllt der Store beim Öffnen, denn die Wortstämme bildet TypeScript.
  `
  CREATE TABLE passage_neu (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    document_text_id TEXT NOT NULL REFERENCES document_text(id) ON DELETE CASCADE,
    start INTEGER NOT NULL,
    "end" INTEGER NOT NULL,
    page INTEGER,
    headings TEXT NOT NULL,
    hash TEXT NOT NULL,
    embedding BLOB,
    model TEXT,
    dimension INTEGER,
    CHECK ((embedding IS NULL) = (model IS NULL) AND (embedding IS NULL) = (dimension IS NULL))
  ) STRICT;
  INSERT INTO passage_neu
    (id, document_text_id, start, "end", page, headings, hash, embedding, model, dimension)
    SELECT id, document_text_id, start, "end", page, headings, hash, embedding, model, dimension
    FROM passage ORDER BY id;
  DROP TABLE passage;
  ALTER TABLE passage_neu RENAME TO passage;
  CREATE INDEX passage_document_text ON passage(document_text_id);

  CREATE VIRTUAL TABLE passage_words USING fts5(
    words, content = '', contentless_delete = 1, tokenize = 'unicode61 remove_diacritics 2'
  );
  CREATE TRIGGER passage_words_loeschen AFTER DELETE ON passage
  BEGIN DELETE FROM passage_words WHERE rowid = old.seq; END;
  `,
  `
  CREATE TABLE api_key (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL UNIQUE CHECK (provider IN ('anthropic', 'openai')),
    -- AES-256-GCM: IV, Tag, Chiffrat. Gebunden an id und provider.
    payload BLOB NOT NULL,
    last4 TEXT NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT;
  CREATE TRIGGER api_key_unveraenderlich BEFORE UPDATE ON api_key
  BEGIN SELECT RAISE(ABORT, 'api_key ist unveränderlich'); END;

  -- Hängt an der normalen Session: Deren Abmelden beendet auch diese.
  CREATE TABLE admin_session (
    token_hash TEXT PRIMARY KEY,
    session_hash TEXT NOT NULL UNIQUE REFERENCES session(token_hash) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE usage_event (
    seq INTEGER PRIMARY KEY,
    -- Millisekunden seit 1970
    at INTEGER NOT NULL,
    purpose TEXT NOT NULL CHECK (purpose IN ('import', 'suche', 'antwort')),
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    input_tokens INTEGER NOT NULL CHECK (input_tokens >= 0),
    output_tokens INTEGER NOT NULL CHECK (output_tokens >= 0),
    cache_read_tokens INTEGER NOT NULL CHECK (cache_read_tokens >= 0),
    cache_write_tokens INTEGER NOT NULL CHECK (cache_write_tokens >= 0)
  ) STRICT;
  CREATE INDEX usage_event_at ON usage_event(at);
  `,
  // Der Dateityp sagt, ob `*` und `#` im Wortlaut Auszeichnung sind. Seiten gibt es nur bei PDF.
  `
  ALTER TABLE citation ADD COLUMN kind TEXT CHECK (kind IN ('txt', 'md', 'docx', 'pdf'));
  UPDATE citation SET kind = coalesce(
    (SELECT v.kind FROM document_text d JOIN source_version v ON v.id = d.version_id
     WHERE d.id = citation.document_text_id),
    CASE WHEN page IS NOT NULL THEN 'pdf' END
  );
  `,
  // Ein Notebook hat mindestens einen Chat. Der bisherige Verlauf wird zum ersten.
  // Ohne Namen heißt: Hier wurde noch nichts gefragt.
  `
  CREATE TABLE chat (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    notebook_id TEXT NOT NULL REFERENCES notebook(id) ON DELETE CASCADE,
    name TEXT
  ) STRICT;
  CREATE INDEX chat_notebook ON chat(notebook_id);
  INSERT INTO chat (id, notebook_id, name)
    SELECT lower(hex(randomblob(16))), n.id,
      (SELECT trim(substr(replace(replace(m.question, char(13), ' '), char(10), ' '), 1, 100))
       FROM message m WHERE m.notebook_id = n.id ORDER BY m.seq LIMIT 1)
    FROM notebook n ORDER BY n.rowid;

  CREATE TABLE message_neu (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    chat_id TEXT NOT NULL REFERENCES chat(id) ON DELETE CASCADE,
    question TEXT NOT NULL,
    segments TEXT NOT NULL DEFAULT '[]',
    search_status TEXT NOT NULL CHECK (search_status IN ('ok', 'teilweise', 'leer', 'fehler')),
    status TEXT NOT NULL
      CHECK (status IN ('wird_erzeugt', 'wird_geprueft', 'fertig', 'unvollstaendig')),
    error TEXT,
    model TEXT NOT NULL,
    revision INTEGER NOT NULL,
    versions TEXT NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT;
  INSERT INTO message_neu
    SELECT m.seq, m.id, c.id, m.question, m.segments, m.search_status, m.status, m.error, m.model,
      m.revision, m.versions, m.created_at
    FROM message m JOIN chat c ON c.notebook_id = m.notebook_id;
  DROP TABLE message;
  ALTER TABLE message_neu RENAME TO message;
  CREATE INDEX message_chat ON message(chat_id);
  `,
  // Wissen hängt am unveränderlichen Dokumenttext und nie an `passage`: Deren Zeilen werden beim
  // Zerlegen ersetzt, und dieselbe ID steht danach vielleicht für eine andere Stelle.
  `
  CREATE TABLE knowledge_run (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    document_text_id TEXT NOT NULL REFERENCES document_text(id) ON DELETE CASCADE,
    step TEXT NOT NULL DEFAULT 'erschliessen' CHECK (step IN ('erschliessen', 'abgleichen')),
    status TEXT NOT NULL DEFAULT 'wartet'
      CHECK (status IN ('wartet', 'laeuft', 'fertig', 'fehler')),
    -- Passagen beim Erschließen, Aussagen beim Abgleichen
    done INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    retryable INTEGER NOT NULL DEFAULT 0 CHECK (retryable IN (0, 1)),
    model TEXT NOT NULL,
    prompt TEXT NOT NULL,
    input_tokens INTEGER NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
    output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
    duration_ms INTEGER NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
    CHECK ((status = 'fehler') = (error IS NOT NULL))
  ) STRICT;
  CREATE INDEX knowledge_run_document_text ON knowledge_run(document_text_id);

  -- Eine Zeile je erschlossener Passage, auch wenn sie keine Aussage enthält.
  CREATE TABLE knowledge_passage (
    run_id TEXT NOT NULL REFERENCES knowledge_run(id) ON DELETE CASCADE,
    start INTEGER NOT NULL,
    "end" INTEGER NOT NULL,
    hash TEXT NOT NULL,
    -- Aussagen, deren Zitat nicht genau einmal in der Passage vorkam
    rejected INTEGER NOT NULL CHECK (rejected >= 0),
    PRIMARY KEY (run_id, start)
  ) STRICT;

  CREATE TABLE claim (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    run_id TEXT NOT NULL,
    passage_start INTEGER NOT NULL,
    subject TEXT NOT NULL,
    attribute TEXT NOT NULL,
    value TEXT NOT NULL,
    unit TEXT,
    basis TEXT,
    negated INTEGER NOT NULL CHECK (negated IN (0, 1)),
    modality TEXT NOT NULL
      CHECK (modality IN ('gilt', 'vorgeschlagen', 'abgelehnt', 'hypothetisch')),
    scope TEXT,
    period TEXT,
    start INTEGER NOT NULL,
    "end" INTEGER NOT NULL,
    supported TEXT NOT NULL CHECK (supported IN ('ja', 'nein', 'ungeprüft')),
    reconciled INTEGER NOT NULL DEFAULT 0 CHECK (reconciled IN (0, 1)),
    CHECK (start >= passage_start AND "end" > start),
    FOREIGN KEY (run_id, passage_start) REFERENCES knowledge_passage(run_id, start)
      ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX claim_passage ON claim(run_id, passage_start);

  CREATE TABLE relation (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    -- NULL heißt: Das Dokument, bei dessen Abgleich sie entstand, ist gelöscht. Sie kann zwei
    -- Aussagen aus anderen Dokumenten verbinden und bleibt dann bestehen.
    run_id TEXT REFERENCES knowledge_run(id) ON DELETE SET NULL,
    -- Bei „löst ab“ ist a die ablösende Aussage.
    a_id TEXT NOT NULL REFERENCES claim(id) ON DELETE CASCADE,
    b_id TEXT NOT NULL REFERENCES claim(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (
      kind IN ('gleich', 'vereinbar', 'widerspricht', 'löst ab', 'unklar', 'ohne Bezug')),
    extent TEXT CHECK (extent IN ('ganz', 'teilweise')),
    question TEXT,
    CHECK (a_id <> b_id),
    CHECK ((kind = 'löst ab') = (extent IS NOT NULL))
  ) STRICT;
  CREATE INDEX relation_run ON relation(run_id);
  CREATE INDEX relation_a ON relation(a_id);
  CREATE INDEX relation_b ON relation(b_id);

  CREATE TABLE relation_evidence (
    seq INTEGER PRIMARY KEY,
    relation_id TEXT NOT NULL REFERENCES relation(id) ON DELETE CASCADE,
    -- NULL heißt: Quelle gelöscht. Die Zeile bleibt, sonst sähe eine Relation mit mehreren
    -- Belegen nach dem Löschen eines davon vollständig belegt aus.
    document_text_id TEXT REFERENCES document_text(id) ON DELETE SET NULL,
    start INTEGER NOT NULL,
    "end" INTEGER NOT NULL,
    CHECK (start >= 0 AND "end" > start)
  ) STRICT;
  CREATE INDEX relation_evidence_relation ON relation_evidence(relation_id);
  CREATE INDEX relation_evidence_document_text ON relation_evidence(document_text_id);

  CREATE TABLE decision (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    notebook_id TEXT NOT NULL REFERENCES notebook(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('verworfen', 'vorrang')),
    -- Bei „vorrang“ ist a die bevorzugte Aussage. NULL heißt: Quelle gelöscht. Titel und Wortlaut
    -- bleiben, damit der Nutzer seine Entscheidung noch versteht.
    a_id TEXT REFERENCES claim(id) ON DELETE SET NULL,
    a_title TEXT NOT NULL,
    a_quoted TEXT NOT NULL,
    b_id TEXT REFERENCES claim(id) ON DELETE SET NULL,
    b_title TEXT NOT NULL,
    b_quoted TEXT NOT NULL,
    reason TEXT,
    created_at TEXT NOT NULL,
    revoked_at TEXT,
    CHECK (a_id <> b_id)
  ) STRICT;
  CREATE INDEX decision_notebook ON decision(notebook_id);
  CREATE INDEX decision_a ON decision(a_id);
  CREATE INDEX decision_b ON decision(b_id);
  -- Sind beide Seiten gelöscht, gibt es nichts mehr zu entscheiden.
  CREATE TRIGGER decision_ohne_seiten AFTER UPDATE ON decision
  WHEN new.a_id IS NULL AND new.b_id IS NULL
  BEGIN DELETE FROM decision WHERE seq = new.seq; END;

  -- Was der Nutzer beim Entscheiden oder bei einer späteren Bestätigung kannte.
  CREATE TABLE decision_known (
    decision_id TEXT NOT NULL REFERENCES decision(id) ON DELETE CASCADE,
    relation_id TEXT NOT NULL REFERENCES relation(id) ON DELETE CASCADE,
    PRIMARY KEY (decision_id, relation_id)
  ) STRICT;
  CREATE INDEX decision_known_relation ON decision_known(relation_id);
  `,
  // Übernommene Aussagen, gezielte Prüfung, Schnappschuss je Entscheidung und Spur je Antwort.
  `
  -- JSON aus „findConditions“; NULL heißt: noch nicht gesucht
  ALTER TABLE knowledge_run ADD COLUMN conditions TEXT;
  -- Lauf der vorigen Fassung, dessen unveränderte Passagen dieser Lauf übernimmt
  ALTER TABLE knowledge_run ADD COLUMN basis_id TEXT
    REFERENCES knowledge_run(id) ON DELETE SET NULL;
  ALTER TABLE claim ADD COLUMN carried_from TEXT REFERENCES claim(id) ON DELETE SET NULL;
  CREATE INDEX claim_carried_from ON claim(carried_from);

  -- Stützt die Fassung dieses Laufs noch die Aussage der vorigen Fassung?
  CREATE TABLE claim_recheck (
    run_id TEXT NOT NULL REFERENCES knowledge_run(id) ON DELETE CASCADE,
    claim_id TEXT NOT NULL REFERENCES claim(id) ON DELETE CASCADE,
    result TEXT NOT NULL CHECK (result IN ('ja', 'nein', 'unklar')),
    PRIMARY KEY (run_id, claim_id)
  ) STRICT;
  CREATE INDEX claim_recheck_claim ON claim_recheck(claim_id);

  -- JSON: die Aussage beim Entscheiden samt „sourceId“
  ALTER TABLE decision ADD COLUMN a_snapshot TEXT;
  ALTER TABLE decision ADD COLUMN b_snapshot TEXT;
  UPDATE decision SET a_snapshot = coalesce(
    (SELECT json_object('id', c.id, 'subject', c.subject, 'attribute', c.attribute,
       'value', c.value, 'unit', c.unit, 'basis', c.basis, 'scope', c.scope, 'period', c.period,
       'title', a_title, 'quoted', a_quoted, 'sourceId', v.source_id)
     FROM claim c JOIN knowledge_run k ON k.id = c.run_id
     JOIN document_text d ON d.id = k.document_text_id
     JOIN source_version v ON v.id = d.version_id WHERE c.id = a_id),
    json_object('id', '', 'subject', '', 'attribute', '', 'value', '', 'unit', NULL, 'basis', NULL,
      'scope', NULL, 'period', NULL, 'title', a_title, 'quoted', a_quoted, 'sourceId', ''));
  UPDATE decision SET b_snapshot = coalesce(
    (SELECT json_object('id', c.id, 'subject', c.subject, 'attribute', c.attribute,
       'value', c.value, 'unit', c.unit, 'basis', c.basis, 'scope', c.scope, 'period', c.period,
       'title', b_title, 'quoted', b_quoted, 'sourceId', v.source_id)
     FROM claim c JOIN knowledge_run k ON k.id = c.run_id
     JOIN document_text d ON d.id = k.document_text_id
     JOIN source_version v ON v.id = d.version_id WHERE c.id = b_id),
    json_object('id', '', 'subject', '', 'attribute', '', 'value', '', 'unit', NULL, 'basis', NULL,
      'scope', NULL, 'period', NULL, 'title', b_title, 'quoted', b_quoted, 'sourceId', ''));

  -- JSON: gefundene Passagen als Stellen im Dokumenttext, denn Passagen werden ersetzt
  ALTER TABLE message ADD COLUMN found TEXT NOT NULL DEFAULT '[]';
  -- Zustand der zitierten Aussagen, auf dem die Antwort beruht
  CREATE TABLE citation_claim (
    citation_id TEXT NOT NULL REFERENCES citation(id) ON DELETE CASCADE,
    claim_id TEXT NOT NULL REFERENCES claim(id) ON DELETE CASCADE,
    state TEXT NOT NULL,
    PRIMARY KEY (citation_id, claim_id)
  ) STRICT;
  CREATE INDEX citation_claim_claim ON citation_claim(claim_id);
  `,
  // Die Wissensschicht schreibt ihre Aufrufe je Anfrage unter zwei neuen Zwecken. CHECK lässt sich nicht ändern, also Tabelle neu bauen.
  `
  CREATE TABLE usage_event_neu (
    seq INTEGER PRIMARY KEY,
    -- Millisekunden seit 1970
    at INTEGER NOT NULL,
    purpose TEXT NOT NULL CHECK (purpose IN ('import', 'suche', 'antwort', 'erschliessen', 'abgleichen')),
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    input_tokens INTEGER NOT NULL CHECK (input_tokens >= 0),
    output_tokens INTEGER NOT NULL CHECK (output_tokens >= 0),
    cache_read_tokens INTEGER NOT NULL CHECK (cache_read_tokens >= 0),
    cache_write_tokens INTEGER NOT NULL CHECK (cache_write_tokens >= 0)
  ) STRICT;
  INSERT INTO usage_event_neu SELECT seq, at, purpose, provider, model, input_tokens, output_tokens,
    cache_read_tokens, cache_write_tokens FROM usage_event;
  DROP TABLE usage_event;
  ALTER TABLE usage_event_neu RENAME TO usage_event;
  CREATE INDEX usage_event_at ON usage_event(at);
  `,
  // Konten. Alte Sitzungen gehören zu keinem Konto und enden, alte Notebooks haben zunächst keinen Besitzer.
  `
  CREATE TABLE user (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    admin INTEGER NOT NULL CHECK (admin IN (0, 1)),
    created_at TEXT NOT NULL
  ) STRICT;

  -- NULL: Das Notebook sieht niemand, bis das erste Admin-Konto es übernimmt.
  ALTER TABLE notebook ADD COLUMN owner_id TEXT REFERENCES user(id) ON DELETE CASCADE;
  CREATE INDEX notebook_owner ON notebook(owner_id);

  DROP TABLE admin_session;
  DROP TABLE session;
  CREATE TABLE session (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX session_user ON session(user_id);
  -- Hängt an der normalen Session: Deren Abmelden beendet auch diese.
  CREATE TABLE admin_session (
    token_hash TEXT PRIMARY KEY,
    session_hash TEXT NOT NULL UNIQUE REFERENCES session(token_hash) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  ) STRICT;
  `,
  // Einstellungen aus dem Admin-Bereich, etwa die Modelle. Wirksam nach einem Neustart.
  `
  CREATE TABLE setting (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) STRICT;
  `,
  // Wie oft der Server während dieses Imports geendet hat, siehe requeueImports.
  `
  ALTER TABLE import_run ADD COLUMN interrupted INTEGER NOT NULL DEFAULT 0;
  `,
]
