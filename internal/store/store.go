// Package store owns each user's SQLite database.
//
// Layout on disk (under the configured data directory):
//
//	users/<hash(userID)>/journal.db   that user's SQLite database (WAL mode)
//
// Directory names are a hash of the SSO user ID, so usernames aren't
// visible on the volume, and one user's data can never be read through
// another user's handle: every request is routed to exactly one file.
package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"embed"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/ncruces/go-sqlite3"
	"github.com/ncruces/go-sqlite3/driver"
	"github.com/ncruces/go-sqlite3/ext/fts5"
)

//go:embed migrations/*.sql
var migrationsFS embed.FS

// timeFormat is fixed-width so timestamps sort correctly as strings.
const timeFormat = "2006-01-02T15:04:05.000000Z"

// dateFormat is the calendar-day format used for entry dates.
const dateFormat = "2006-01-02"

// Store is one user's open database.
type Store struct {
	db  *sql.DB
	now func() time.Time
}

// DB exposes the underlying handle (for tests and ad-hoc tooling).
func (s *Store) DB() *sql.DB { return s.db }

// Manager opens per-user stores on demand and closes idle ones.
type Manager struct {
	dataDir string
	idle    time.Duration

	mu   sync.Mutex
	open map[string]*handle
}

type handle struct {
	store    *Store
	refs     int
	lastUsed time.Time
}

// NewManager creates a Manager rooted at dataDir. idle is how long an
// unused database stays open.
func NewManager(dataDir string, idle time.Duration) (*Manager, error) {
	if err := os.MkdirAll(filepath.Join(dataDir, "users"), 0o700); err != nil {
		return nil, err
	}
	return &Manager{dataDir: dataDir, idle: idle, open: map[string]*handle{}}, nil
}

// UserDir returns the directory holding userID's database.
func (m *Manager) UserDir(userID string) string {
	sum := sha256.Sum256([]byte("local-journal/user/" + userID))
	return filepath.Join(m.dataDir, "users", hex.EncodeToString(sum[:16]))
}

// Acquire returns userID's store, opening (and creating/migrating) it if
// needed. The caller must call release when done.
func (m *Manager) Acquire(ctx context.Context, userID string) (s *Store, release func(), err error) {
	if userID == "" {
		return nil, nil, errors.New("store: empty user ID")
	}
	m.mu.Lock()
	defer m.mu.Unlock()

	h, ok := m.open[userID]
	if !ok {
		dir := m.UserDir(userID)
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return nil, nil, err
		}
		st, err := Open(ctx, filepath.Join(dir, "journal.db"))
		if err != nil {
			return nil, nil, err
		}
		h = &handle{store: st}
		m.open[userID] = h
	}
	h.refs++
	h.lastUsed = time.Now()

	var once sync.Once
	return h.store, func() {
		once.Do(func() {
			m.mu.Lock()
			h.refs--
			h.lastUsed = time.Now()
			m.mu.Unlock()
		})
	}, nil
}

// Open opens (creating if needed) the database at path and applies
// pending migrations.
func Open(ctx context.Context, path string) (*Store, error) {
	return open(ctx, "file:"+filepath.ToSlash(path)+"?_txlock=immediate", 4)
}

// OpenMemory opens a private in-memory database (tests).
func OpenMemory(ctx context.Context) (*Store, error) {
	// A single connection: each new connection to ":memory:" is a new database.
	return open(ctx, "file::memory:?_txlock=immediate", 1)
}

func open(ctx context.Context, dsn string, conns int) (*Store, error) {
	db, err := driver.Open(dsn, func(c *sqlite3.Conn) error {
		// Full-text search is a separately compiled extension.
		if err := fts5.Register(c); err != nil {
			return err
		}
		return c.Exec(`PRAGMA busy_timeout=10000;` +
			`PRAGMA foreign_keys=ON;` +
			`PRAGMA temp_store=memory;` +
			`PRAGMA journal_mode=WAL;` +
			`PRAGMA synchronous=NORMAL;`)
	})
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(conns)
	db.SetConnMaxIdleTime(5 * time.Minute)
	s := &Store{db: db, now: time.Now}
	if err := s.migrate(ctx); err != nil {
		db.Close()
		return nil, fmt.Errorf("store: migrating: %w", err)
	}
	return s, nil
}

// Close closes the database.
func (s *Store) Close() error { return s.db.Close() }

// SetClock overrides the store's clock (tests).
func (s *Store) SetClock(now func() time.Time) { s.now = now }

func (s *Store) timestamp() string { return s.now().UTC().Format(timeFormat) }

// migrate applies migrations/NNNN_*.sql in order, tracked by PRAGMA user_version.
func (s *Store) migrate(ctx context.Context) error {
	entries, err := fs.ReadDir(migrationsFS, "migrations")
	if err != nil {
		return err
	}
	type mig struct {
		version int
		name    string
	}
	var migs []mig
	for _, e := range entries {
		num, _, ok := strings.Cut(e.Name(), "_")
		v, err := strconv.Atoi(num)
		if !ok || err != nil {
			return fmt.Errorf("bad migration filename %q", e.Name())
		}
		migs = append(migs, mig{v, e.Name()})
	}
	sort.Slice(migs, func(i, j int) bool { return migs[i].version < migs[j].version })

	var current int
	if err := s.db.QueryRowContext(ctx, `PRAGMA user_version`).Scan(&current); err != nil {
		return err
	}
	for _, m := range migs {
		if m.version <= current {
			continue
		}
		body, err := migrationsFS.ReadFile("migrations/" + m.name)
		if err != nil {
			return err
		}
		tx, err := s.db.BeginTx(ctx, nil)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, string(body)); err != nil {
			tx.Rollback()
			return fmt.Errorf("%s: %w", m.name, err)
		}
		if _, err := tx.ExecContext(ctx, fmt.Sprintf("PRAGMA user_version = %d", m.version)); err != nil {
			tx.Rollback()
			return err
		}
		if err := tx.Commit(); err != nil {
			return err
		}
	}
	return nil
}

// Run closes databases idle longer than the idle timeout until ctx is
// cancelled. Call CloseAll once in-flight requests have drained.
func (m *Manager) Run(ctx context.Context) {
	t := time.NewTicker(time.Minute)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			m.reap()
		}
	}
}

func (m *Manager) reap() {
	m.mu.Lock()
	defer m.mu.Unlock()
	for id, h := range m.open {
		if h.refs == 0 && time.Since(h.lastUsed) > m.idle {
			if err := h.store.Close(); err != nil {
				slog.Warn("closing idle database", "err", err)
			}
			delete(m.open, id)
		}
	}
}

// CloseAll closes every open database.
func (m *Manager) CloseAll() {
	m.mu.Lock()
	defer m.mu.Unlock()
	for id, h := range m.open {
		h.store.Close()
		delete(m.open, id)
	}
}

// OpenCount reports how many user databases are currently open.
func (m *Manager) OpenCount() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	return len(m.open)
}
