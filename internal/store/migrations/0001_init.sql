-- One copy of this schema per user database, so there are no user_id columns.
-- Timestamps are fixed-width UTC strings (store.timeFormat) so they sort
-- lexically; entry_date is the calendar day an entry is about (YYYY-MM-DD),
-- independent of when it was written.

CREATE TABLE entries (
    id          TEXT PRIMARY KEY,
    title       TEXT    NOT NULL DEFAULT '',
    body        TEXT    NOT NULL DEFAULT '',
    entry_date  TEXT    NOT NULL,
    mood        INTEGER CHECK (mood BETWEEN 1 AND 5),
    starred     INTEGER NOT NULL DEFAULT 0,
    word_count  INTEGER NOT NULL DEFAULT 0,
    version     INTEGER NOT NULL DEFAULT 1,
    created_at  TEXT    NOT NULL,
    updated_at  TEXT    NOT NULL,
    deleted_at  TEXT
);

CREATE INDEX entries_timeline ON entries (entry_date DESC, created_at DESC, id DESC);
CREATE INDEX entries_deleted ON entries (deleted_at);

CREATE TABLE entry_tags (
    entry_id TEXT NOT NULL REFERENCES entries (id) ON DELETE CASCADE,
    tag      TEXT NOT NULL,
    PRIMARY KEY (entry_id, tag)
);

CREATE INDEX entry_tags_tag ON entry_tags (tag);

-- Full-text index, kept in sync by the store inside the same transaction as
-- each write (rowid = entries.rowid).
CREATE VIRTUAL TABLE entries_fts USING fts5 (
    title,
    body,
    tags,
    tokenize = 'porter unicode61 remove_diacritics 2'
);

-- "Current notes": a small, living set of notes about what's going on now
-- (to-dos, ideas, things to remember), separate from the dated journal.
CREATE TABLE notes (
    id          TEXT PRIMARY KEY,
    title       TEXT    NOT NULL DEFAULT '',
    body        TEXT    NOT NULL DEFAULT '',
    color       TEXT    NOT NULL DEFAULT 'default',
    pinned      INTEGER NOT NULL DEFAULT 0,
    archived    INTEGER NOT NULL DEFAULT 0,
    version     INTEGER NOT NULL DEFAULT 1,
    created_at  TEXT    NOT NULL,
    updated_at  TEXT    NOT NULL
);

CREATE INDEX notes_board ON notes (archived, pinned DESC, updated_at DESC);
