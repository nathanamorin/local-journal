package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"

	"github.com/google/uuid"
)

// NoteColors are the allowed note colors (rendered as theme-aware tints).
var NoteColors = []string{"default", "yellow", "green", "blue", "purple", "pink", "orange"}

// MaxNoteBodyLen caps a note's body.
const MaxNoteBodyLen = 50_000

// Note is a "current note": a living note about what's going on now.
type Note struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	Body      string `json:"body"`
	Color     string `json:"color"`
	Pinned    bool   `json:"pinned"`
	Archived  bool   `json:"archived"`
	Version   int    `json:"version"`
	CreatedAt string `json:"created_at"`
	UpdatedAt string `json:"updated_at"`
}

// NoteInput creates a note.
type NoteInput struct {
	ID        string `json:"id,omitempty"`
	Title     string `json:"title"`
	Body      string `json:"body"`
	Color     string `json:"color"`
	Pinned    bool   `json:"pinned"`
	Archived  bool   `json:"archived"`
	CreatedAt string `json:"created_at,omitempty"`
	UpdatedAt string `json:"updated_at,omitempty"`
}

// NotePatch updates the fields that are set.
type NotePatch struct {
	Title    *string
	Body     *string
	Color    *string
	Pinned   *bool
	Archived *bool
}

func validColor(c string) bool {
	for _, x := range NoteColors {
		if c == x {
			return true
		}
	}
	return false
}

func validateNote(v *ValidationError, title, body, color *string) {
	validateText(v, title, nil)
	if body != nil && len([]rune(*body)) > MaxNoteBodyLen {
		v.add("body", "must be at most %d characters", MaxNoteBodyLen)
	}
	if color != nil && !validColor(*color) {
		v.add("color", "must be one of %s", strings.Join(NoteColors, ", "))
	}
}

const noteColumns = `id, title, body, color, pinned, archived, version, created_at, updated_at`

func scanNote(row scanner) (Note, error) {
	var n Note
	err := row.Scan(&n.ID, &n.Title, &n.Body, &n.Color, &n.Pinned, &n.Archived, &n.Version, &n.CreatedAt, &n.UpdatedAt)
	return n, err
}

// CreateNote validates and stores a new note.
func (s *Store) CreateNote(ctx context.Context, in NoteInput) (Note, error) {
	if in.Color == "" {
		in.Color = "default"
	}
	v := &ValidationError{}
	validateNote(v, &in.Title, &in.Body, &in.Color)
	if strings.TrimSpace(in.Title) == "" && strings.TrimSpace(in.Body) == "" {
		v.add("body", "a note needs a title or some text")
	}
	if in.ID != "" {
		if _, err := uuid.Parse(in.ID); err != nil {
			v.add("id", "must be a UUID")
		}
	}
	if err := v.orNil(); err != nil {
		return Note{}, err
	}
	if in.ID == "" {
		in.ID = uuid.Must(uuid.NewV7()).String()
	}
	now := s.timestamp()
	created, updated := now, now
	if in.CreatedAt != "" {
		created = in.CreatedAt
	}
	if in.UpdatedAt != "" {
		updated = in.UpdatedAt
	}
	if _, err := s.db.ExecContext(ctx, `INSERT INTO notes (id, title, body, color, pinned, archived, version, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`, in.ID, in.Title, in.Body, in.Color, in.Pinned, in.Archived, created, updated); err != nil {
		return Note{}, err
	}
	return s.GetNote(ctx, in.ID)
}

// GetNote returns a note by ID.
func (s *Store) GetNote(ctx context.Context, id string) (Note, error) {
	n, err := scanNote(s.db.QueryRowContext(ctx, `SELECT `+noteColumns+` FROM notes WHERE id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return Note{}, ErrNotFound
	}
	return n, err
}

// NoteQuery filters ListNotes.
type NoteQuery struct {
	Archived bool
	Q        string
}

// ListNotes returns active (or archived) notes, pinned first, then most
// recently updated.
func (s *Store) ListNotes(ctx context.Context, q NoteQuery) ([]Note, error) {
	where := `archived = ?`
	args := []any{q.Archived}
	if t := strings.TrimSpace(q.Q); t != "" {
		where += ` AND (title LIKE ? ESCAPE '\' OR body LIKE ? ESCAPE '\')`
		like := "%" + strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(t) + "%"
		args = append(args, like, like)
	}
	rows, err := s.db.QueryContext(ctx, `SELECT `+noteColumns+` FROM notes WHERE `+where+` ORDER BY pinned DESC, updated_at DESC, id DESC`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Note{}
	for rows.Next() {
		n, err := scanNote(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, rows.Err()
}

// UpdateNote applies p to note id with optimistic concurrency (see UpdateEntry).
func (s *Store) UpdateNote(ctx context.Context, id string, p NotePatch, expectedVersion int) (Note, error) {
	v := &ValidationError{}
	validateNote(v, p.Title, p.Body, p.Color)
	if err := v.orNil(); err != nil {
		return Note{}, err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Note{}, err
	}
	defer tx.Rollback()
	cur, err := scanNote(tx.QueryRowContext(ctx, `SELECT `+noteColumns+` FROM notes WHERE id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return Note{}, ErrNotFound
	}
	if err != nil {
		return Note{}, err
	}
	if expectedVersion > 0 && expectedVersion != cur.Version {
		return Note{}, &ConflictError{CurrentVersion: cur.Version}
	}
	if p.Title != nil {
		cur.Title = *p.Title
	}
	if p.Body != nil {
		cur.Body = *p.Body
	}
	if p.Color != nil {
		cur.Color = *p.Color
	}
	if p.Pinned != nil {
		cur.Pinned = *p.Pinned
	}
	if p.Archived != nil {
		cur.Archived = *p.Archived
	}
	if _, err := tx.ExecContext(ctx, `UPDATE notes SET title = ?, body = ?, color = ?, pinned = ?, archived = ?,
		version = version + 1, updated_at = ? WHERE id = ?`,
		cur.Title, cur.Body, cur.Color, cur.Pinned, cur.Archived, s.timestamp(), id); err != nil {
		return Note{}, err
	}
	if err := tx.Commit(); err != nil {
		return Note{}, err
	}
	return s.GetNote(ctx, id)
}

// DeleteNote permanently deletes a note.
func (s *Store) DeleteNote(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM notes WHERE id = ?`, id)
	return affected(res, err)
}
