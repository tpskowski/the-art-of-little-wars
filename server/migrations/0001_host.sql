CREATE TABLE accounts (
    id TEXT PRIMARY KEY NOT NULL,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'player')),
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY NOT NULL,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_by_expiry ON sessions(expires_at);

CREATE TABLE releases (
    digest TEXT PRIMARY KEY NOT NULL,
    system_id TEXT NOT NULL,
    version TEXT NOT NULL,
    manifest TEXT NOT NULL CHECK (json_valid(manifest)),
    inventory TEXT NOT NULL CHECK (json_valid(inventory)),
    enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
    is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0,1) AND is_default <= enabled),
    installed_at INTEGER NOT NULL DEFAULT (unixepoch()),
    UNIQUE (system_id, version)
);
CREATE UNIQUE INDEX default_per_system ON releases(system_id) WHERE is_default = 1;

CREATE TABLE rosters (
    id TEXT PRIMARY KEY NOT NULL,
    owner_id TEXT NOT NULL REFERENCES accounts(id),
    release_digest TEXT NOT NULL REFERENCES releases(digest) ON DELETE RESTRICT,
    revision INTEGER NOT NULL CHECK (revision > 0),
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1)),
    summary TEXT NOT NULL CHECK (json_valid(summary)),
    updated_at INTEGER NOT NULL
);
CREATE INDEX library ON rosters(owner_id, updated_at DESC);
CREATE INDEX rosters_by_release ON rosters(release_digest);

CREATE TABLE revisions (
    roster_id TEXT NOT NULL REFERENCES rosters(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    document_schema INTEGER NOT NULL,
    document TEXT NOT NULL CHECK (json_valid(document)),
    summary TEXT NOT NULL CHECK (json_valid(summary)),
    saved_at INTEGER NOT NULL,
    PRIMARY KEY (roster_id, revision)
);

-- A seed package is applied at most once per data directory.
CREATE TABLE settings (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
);
