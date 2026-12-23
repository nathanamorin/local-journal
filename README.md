# local-journal

A self-hosted, private journal with a board of **current notes**, built as an
installable PWA. Each SSO user gets their own SQLite database.

- **Journal**: dated entries in Markdown with mood, tags, stars and
  full-text search. Autosaves as you type. A month calendar with streaks,
  "on this day", and a trash you can restore from.
- **Current notes**: short-lived sticky notes for what's going on right
  now (to-dos, plans, ideas), with clickable checklists, colors, pinning
  and archiving. Any note can become a journal entry.
- **Works everywhere**: responsive desktop/phone layouts, light and dark
  themes, keyboard shortcuts, offline reading, and edits that are kept on
  the device until the server has them.

It's built for a cluster where the Istio Gateway puts the app behind
Pocket ID SSO (via oauth2-proxy). The deployment manifests live in
`k8s-deployment/deployments/apps/local-journal.yaml`, and
[`deployment/deployment.yaml`](deployment/deployment.yaml) here is a generic
example.

## Architecture

```
browser ──► Istio Gateway ──ext_authz──► oauth2-proxy ──► Pocket ID
                │  (injects X-Auth-Request-User / -Email / -Access-Token)
                ▼
         local-journal (Go, one static binary, UI embedded)
                │
                └─ /data/users/<sha256(user)>/journal.db   SQLite (WAL, FTS5)
```

| Path | What |
|---|---|
| `cmd/server` | Entry point: config, graceful shutdown |
| `internal/api` | Echo HTTP API under `/api/v1`, auth, SPA serving, [`openapi.yaml`](internal/api/openapi.yaml) |
| `internal/store` | Per-user SQLite databases, migrations, queries, search, stats, export/import |
| `internal/identity` | SSO headers and the OIDC userinfo profile lookup |
| `web/` | React 19 + TypeScript + Vite PWA (embedded via `web/embed.go`) |

**Identity fails closed.** Every `/api` request needs `X-Auth-Request-User`
(set by oauth2-proxy). Without it the API returns `401`; there is no
anonymous user. The header is only trustworthy because the namespace's
NetworkPolicy admits ingress solely from the Istio Gateway.
`JOURNAL_DEV_USER` exists only for local development.

**One database per user.** A user's database is opened on their first
request and closed after `JOURNAL_IDLE_CLOSE` of inactivity. Directory
names are hashes of the user ID, so the volume doesn't reveal usernames,
and a request can only ever touch its own user's file. SQLite is pure Go
([`ncruces/go-sqlite3`](https://github.com/ncruces/go-sqlite3), with the
FTS5 extension for search), so the binary is CGO-free and the image is
distroless.

### Schema

`internal/store/migrations/` (one copy per user database, so there are no `user_id` columns):

| Table | Purpose |
|---|---|
| `entries` | `title`, Markdown `body`, `entry_date` (the day it's about), `mood` 1-5, `starred`, `word_count`, `version`, timestamps, `deleted_at` (trash) |
| `entry_tags` | Normalized tags (lowercase, `a-z0-9-_`) |
| `entries_fts` | FTS5 index over title, body and tags (porter stemming, diacritics folded), updated in the same transaction as each write |
| `notes` | Current notes: `title`, Markdown `body`, `color`, `pinned`, `archived`, `version` |

Trashed entries are purged after 30 days.

## API

JSON under `/api/v1`; the full contract is
[`internal/api/openapi.yaml`](internal/api/openapi.yaml) (also served at
`/api/v1/openapi.yaml`, and a test keeps it in sync with the router).

| Method & path | |
|---|---|
| `GET /me` | Signed-in user (name/picture from Pocket ID) |
| `GET /entries?q&tag&starred&from&to&month_day&trashed&limit&cursor` | Entries, newest first, cursor-paginated; `q` is full-text search with highlighted snippets |
| `POST /entries` | Create (optional client-generated `id` makes retries idempotent) |
| `GET/PATCH/DELETE /entries/{id}` | Read / partial update / move to trash (`?permanent=true` deletes a trashed entry) |
| `POST /entries/{id}/restore`, `DELETE /trash` | Restore / empty the trash |
| `GET /tags`, `GET /calendar?from&to`, `GET /stats?today` | Tags in use, per-day summaries, streaks and totals |
| `GET/POST /notes`, `GET/PATCH/DELETE /notes/{id}` | Current notes (`?archived=true` for the archive) |
| `GET /export?format=json\|markdown`, `POST /import` | Download everything; re-import a JSON export (idempotent) |

Conventions:

- **Errors** are [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457)
  `application/problem+json` with a stable `code` (`validation_failed`,
  `version_conflict`, `not_found`, ...) and per-field `errors`.
- **Optimistic concurrency**: resources carry a `version`, returned as a
  strong `ETag`. Send it back as `If-Match` on `PATCH`/`DELETE`; a stale
  version gets `412` with `current_version`. The editor uses this to show a
  "changed on another device" choice instead of silently overwriting.
  `GET` honors `If-None-Match` (`304`).
- **PATCH is partial**: only fields present change; unknown fields are `422`.
- **Lists** are `{"items": [...], "next_cursor": "..."|null}` with opaque
  keyset cursors (stable under inserts).
- **Hardening**: JSON-only writes, `Sec-Fetch-Site` cross-site writes
  rejected, body limits, strict CSP, `Cache-Control: private, no-cache` on
  all API responses, and query strings are never logged (they can contain
  search terms).

## Development

```sh
make dev       # API on :8080 as user "dev" (data in .data/)
make web-dev   # Vite on :5173 with hot reload, proxying /api to :8080
```

Or `make build && ./local-journal` (set `JOURNAL_DEV_USER=dev`) for the
production bundle.

### Tests

```sh
make test      # gofmt, go vet, Go unit + HTTP API tests; TS typecheck + Vitest
make e2e       # Playwright against the real server, desktop + mobile (Pixel 7)
```

- **Go** (`internal/store`, `internal/api`): queries, search, pagination,
  streaks, export/import, per-user isolation, the HTTP contract (status
  codes, ETags/412s, problem details, CSRF/body-limit hygiene, SPA
  fallback) and OpenAPI/router parity.
- **Vitest + Testing Library** (`web/src/**/*.test.ts(x)`): the API client,
  Markdown/date helpers, components, and pages, including editor autosave,
  conflict resolution, offline drafts and note interactions.
- **Playwright** (`web/e2e`): full user journeys on desktop and phone
  layouts, offline/online sync, two-device conflicts, a no-horizontal-scroll
  check, and axe-core WCAG 2.1 AA scans of every page. Each test signs in as
  its own user via the SSO header, so tests run in parallel on isolated data.

CI (`.github/workflows/test.yml`) runs all three on every push and PR;
`docker-publish.yml` builds and pushes `ghcr.io/nathanamorin/local-journal`
(tags `main`, `sha-<short>`, semver) and signs it with cosign.

## Configuration

| Env var | Default | |
|---|---|---|
| `JOURNAL_DATA_DIR` | `/data` | Where user databases live |
| `JOURNAL_ADDR` | `:8080` | Listen address |
| `JOURNAL_IDLE_CLOSE` | `15m` | Close a user's database after this long unused |
| `JOURNAL_USER_INFO_URL` | *(unset)* | OIDC userinfo endpoint, called with the forwarded access token for the user's name/picture |
| `JOURNAL_PICTURE_URL` | *(unset)* | Picture URL template (`{sub}` = user ID) used when userinfo has none; for Pocket ID `https://<issuer>/api/users/{sub}/profile-picture.png` |
| `JOURNAL_DEV_USER` | *(unset)* | **Local development only**: user to assume when the SSO header is missing |
| `JOURNAL_LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` (JSON logs) |
| `TZ` | UTC | Fallback time zone for "today" (clients send their own date) |

## Deployment notes

- Single replica with `strategy: Recreate` on an RWO volume: SQLite must
  have exactly one writer.
- The container runs as UID 65532 with a read-only root filesystem; mount
  the data volume at `/data` (with `fsGroup: 65532`) and an `emptyDir` at
  `/tmp`.
- The PWA manifest and icons must bypass the SSO gate (browsers fetch them
  without cookies): `/manifest.webmanifest`, `/favicon.svg`, `/icons/*`,
  `/robots.txt`.
- Back up the volume (e.g. VolSync + restic). Databases are in WAL mode;
  a crash-consistent snapshot is safe to restore.
