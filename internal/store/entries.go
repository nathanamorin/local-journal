package store

import (
	"context"
	"database/sql"
	"encoding/base64"
	"errors"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
)

// Limits on user input.
const (
	MaxTitleLen    = 300
	MaxBodyLen     = 200_000
	MaxTags        = 20
	MaxTagLen      = 40
	DefaultLimit   = 20
	MaxLimit       = 100
	TrashRetention = 30 * 24 * time.Hour
)

// EntryMeta is everything about an entry except its body.
type EntryMeta struct {
	ID        string   `json:"id"`
	Title     string   `json:"title"`
	EntryDate string   `json:"entry_date"`
	Mood      *int     `json:"mood"`
	Starred   bool     `json:"starred"`
	Tags      []string `json:"tags"`
	WordCount int      `json:"word_count"`
	Version   int      `json:"version"`
	CreatedAt string   `json:"created_at"`
	UpdatedAt string   `json:"updated_at"`
	DeletedAt *string  `json:"deleted_at"`
}

// Entry is a full journal entry.
type Entry struct {
	EntryMeta
	Body string `json:"body"`
}

// EntrySummary is the list representation of an entry: a plain-text
// excerpt instead of the body and, for searches, a snippet around the
// match. Snippet highlights are delimited by SnippetStart/SnippetEnd.
type EntrySummary struct {
	EntryMeta
	Excerpt string `json:"excerpt"`
	Snippet string `json:"snippet,omitempty"`
}

// Search snippet highlight delimiters (control characters, so they can't
// collide with user text and are trivially split on by the client).
const (
	SnippetStart = "\u0002"
	SnippetEnd   = "\u0003"
)

// EntryInput creates an entry. Zero values are fine: EntryDate defaults
// to today (in the caller-supplied loc via DefaultDate).
type EntryInput struct {
	ID        string   `json:"id,omitempty"`
	Title     string   `json:"title"`
	Body      string   `json:"body"`
	EntryDate string   `json:"entry_date"`
	Mood      *int     `json:"mood"`
	Starred   bool     `json:"starred"`
	Tags      []string `json:"tags"`
	// CreatedAt/UpdatedAt are honored only by Import.
	CreatedAt string `json:"created_at,omitempty"`
	UpdatedAt string `json:"updated_at,omitempty"`
}

// NullableInt is a PATCH field that may be absent, null, or a value.
type NullableInt struct {
	Set   bool
	Value *int
}

// EntryPatch updates the fields that are set.
type EntryPatch struct {
	Title     *string
	Body      *string
	EntryDate *string
	Mood      NullableInt
	Starred   *bool
	Tags      *[]string
}

// EntryQuery filters ListEntries.
type EntryQuery struct {
	Q        string // full-text search
	Tag      string
	Starred  bool
	From     string // inclusive YYYY-MM-DD
	To       string // inclusive YYYY-MM-DD
	MonthDay string // MM-DD, e.g. "On this day"
	Trashed  bool
	Limit    int
	Cursor   string
}

var (
	monthDayRe = regexp.MustCompile(`^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$`)
	tagCharRe  = regexp.MustCompile(`[^\p{L}\p{N}_-]+`)
)

// ValidDate reports whether s is a real YYYY-MM-DD date.
func ValidDate(s string) bool {
	_, err := time.Parse(dateFormat, s)
	return err == nil && len(s) == 10
}

// NormalizeTag lowercases a tag, strips a leading '#', turns whitespace
// into '-' and drops other punctuation. Returns "" for an unusable tag.
func NormalizeTag(t string) string {
	t = strings.TrimSpace(strings.ToLower(t))
	t = strings.TrimLeft(t, "#")
	t = strings.Join(strings.Fields(t), "-")
	t = tagCharRe.ReplaceAllString(t, "")
	t = strings.Trim(t, "-_")
	return t
}

func normalizeTags(tags []string, v *ValidationError) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, raw := range tags {
		t := NormalizeTag(raw)
		if t == "" || seen[t] {
			continue
		}
		if utf8.RuneCountInString(t) > MaxTagLen {
			v.add("tags", "tag %q is longer than %d characters", t, MaxTagLen)
			continue
		}
		seen[t] = true
		out = append(out, t)
	}
	if len(out) > MaxTags {
		v.add("tags", "at most %d tags are allowed", MaxTags)
	}
	sort.Strings(out)
	return out
}

func validateText(v *ValidationError, title, body *string) {
	if title != nil && utf8.RuneCountInString(*title) > MaxTitleLen {
		v.add("title", "must be at most %d characters", MaxTitleLen)
	}
	if body != nil && utf8.RuneCountInString(*body) > MaxBodyLen {
		v.add("body", "must be at most %d characters", MaxBodyLen)
	}
}

func validateMood(v *ValidationError, mood *int) {
	if mood != nil && (*mood < 1 || *mood > 5) {
		v.add("mood", "must be between 1 and 5, or null")
	}
}

// WordCount counts whitespace-separated words containing a letter or digit
// (so Markdown punctuation like "-" or "##" doesn't count).
func WordCount(s ...string) int {
	n := 0
	for _, part := range s {
		for _, w := range strings.Fields(part) {
			if strings.IndexFunc(w, func(r rune) bool { return unicode.IsLetter(r) || unicode.IsNumber(r) }) >= 0 {
				n++
			}
		}
	}
	return n
}

var (
	mdLinkRe   = regexp.MustCompile(`!?\[([^\]]*)\]\([^)]*\)`)
	mdPrefixRe = regexp.MustCompile(`(?m)^\s*(#{1,6}\s+|>\s?|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)`)
	mdInlineRe = regexp.MustCompile("[*_`~]+")
)

// Excerpt returns roughly the first n characters of body as plain text.
func Excerpt(body string, n int) string {
	s := mdLinkRe.ReplaceAllString(body, "$1")
	s = mdPrefixRe.ReplaceAllString(s, "")
	s = mdInlineRe.ReplaceAllString(s, "")
	s = strings.Join(strings.Fields(s), " ")
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	r := []rune(s)[:n]
	cut := string(r)
	if i := strings.LastIndexByte(cut, ' '); i > n/2 {
		cut = cut[:i]
	}
	return strings.TrimRight(cut, " ,.;:") + "…"
}

const entryColumns = `e.id, e.title, e.body, e.entry_date, e.mood, e.starred, e.word_count, e.version,
	e.created_at, e.updated_at, e.deleted_at,
	COALESCE((SELECT group_concat(tag, ',') FROM (SELECT tag FROM entry_tags t WHERE t.entry_id = e.id ORDER BY tag)), '')`

type scanner interface{ Scan(...any) error }

func scanEntry(row scanner, extra ...any) (Entry, error) {
	var e Entry
	var mood sql.NullInt64
	var deleted sql.NullString
	var tags string
	dest := append([]any{&e.ID, &e.Title, &e.Body, &e.EntryDate, &mood, &e.Starred, &e.WordCount, &e.Version,
		&e.CreatedAt, &e.UpdatedAt, &deleted, &tags}, extra...)
	if err := row.Scan(dest...); err != nil {
		return Entry{}, err
	}
	if mood.Valid {
		m := int(mood.Int64)
		e.Mood = &m
	}
	if deleted.Valid {
		e.DeletedAt = &deleted.String
	}
	e.Tags = []string{}
	if tags != "" {
		e.Tags = strings.Split(tags, ",")
	}
	return e, nil
}

// CreateEntry validates and stores a new entry. defaultDate is used when
// in.EntryDate is empty (the caller's "today").
func (s *Store) CreateEntry(ctx context.Context, in EntryInput, defaultDate string) (Entry, error) {
	if in.EntryDate == "" {
		in.EntryDate = defaultDate
	}
	v := &ValidationError{}
	validateText(v, &in.Title, &in.Body)
	validateMood(v, in.Mood)
	if !ValidDate(in.EntryDate) {
		v.add("entry_date", "must be a date in YYYY-MM-DD format")
	}
	tags := normalizeTags(in.Tags, v)
	if in.ID != "" {
		if _, err := uuid.Parse(in.ID); err != nil {
			v.add("id", "must be a UUID")
		}
	}
	if err := v.orNil(); err != nil {
		return Entry{}, err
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

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Entry{}, err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `INSERT INTO entries (id, title, body, entry_date, mood, starred, word_count, version, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
		in.ID, in.Title, in.Body, in.EntryDate, in.Mood, in.Starred, WordCount(in.Title, in.Body), created, updated)
	if err != nil {
		return Entry{}, err
	}
	rowid, err := res.LastInsertId()
	if err != nil {
		return Entry{}, err
	}
	if err := writeTags(ctx, tx, in.ID, tags); err != nil {
		return Entry{}, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO entries_fts (rowid, title, body, tags) VALUES (?, ?, ?, ?)`,
		rowid, in.Title, in.Body, strings.Join(tags, " ")); err != nil {
		return Entry{}, err
	}
	if err := tx.Commit(); err != nil {
		return Entry{}, err
	}
	return s.GetEntry(ctx, in.ID)
}

func writeTags(ctx context.Context, tx *sql.Tx, id string, tags []string) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM entry_tags WHERE entry_id = ?`, id); err != nil {
		return err
	}
	for _, t := range tags {
		if _, err := tx.ExecContext(ctx, `INSERT INTO entry_tags (entry_id, tag) VALUES (?, ?)`, id, t); err != nil {
			return err
		}
	}
	return nil
}

// GetEntry returns an entry by ID, including trashed ones.
func (s *Store) GetEntry(ctx context.Context, id string) (Entry, error) {
	e, err := scanEntry(s.db.QueryRowContext(ctx, `SELECT `+entryColumns+` FROM entries e WHERE e.id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return Entry{}, ErrNotFound
	}
	return e, err
}

// UpdateEntry applies p to entry id. If expectedVersion > 0 and doesn't
// match the stored version, it returns a *ConflictError and changes nothing.
// Trashed entries can't be edited.
func (s *Store) UpdateEntry(ctx context.Context, id string, p EntryPatch, expectedVersion int) (Entry, error) {
	v := &ValidationError{}
	validateText(v, p.Title, p.Body)
	if p.Mood.Set {
		validateMood(v, p.Mood.Value)
	}
	if p.EntryDate != nil && !ValidDate(*p.EntryDate) {
		v.add("entry_date", "must be a date in YYYY-MM-DD format")
	}
	var tags []string
	if p.Tags != nil {
		tags = normalizeTags(*p.Tags, v)
	}
	if err := v.orNil(); err != nil {
		return Entry{}, err
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Entry{}, err
	}
	defer tx.Rollback()

	var rowid int64
	cur, err := scanEntry(tx.QueryRowContext(ctx, `SELECT `+entryColumns+`, e.rowid FROM entries e WHERE e.id = ?`, id), &rowid)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && cur.DeletedAt != nil) {
		return Entry{}, ErrNotFound
	}
	if err != nil {
		return Entry{}, err
	}
	if expectedVersion > 0 && expectedVersion != cur.Version {
		return Entry{}, &ConflictError{CurrentVersion: cur.Version}
	}

	next := cur
	if p.Title != nil {
		next.Title = *p.Title
	}
	if p.Body != nil {
		next.Body = *p.Body
	}
	if p.EntryDate != nil {
		next.EntryDate = *p.EntryDate
	}
	if p.Mood.Set {
		next.Mood = p.Mood.Value
	}
	if p.Starred != nil {
		next.Starred = *p.Starred
	}
	if p.Tags != nil {
		next.Tags = tags
	}

	if _, err := tx.ExecContext(ctx, `UPDATE entries SET title = ?, body = ?, entry_date = ?, mood = ?, starred = ?,
		word_count = ?, version = version + 1, updated_at = ? WHERE id = ?`,
		next.Title, next.Body, next.EntryDate, next.Mood, next.Starred, WordCount(next.Title, next.Body), s.timestamp(), id); err != nil {
		return Entry{}, err
	}
	if p.Tags != nil {
		if err := writeTags(ctx, tx, id, tags); err != nil {
			return Entry{}, err
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE entries_fts SET title = ?, body = ?, tags = ? WHERE rowid = ?`,
		next.Title, next.Body, strings.Join(next.Tags, " "), rowid); err != nil {
		return Entry{}, err
	}
	if err := tx.Commit(); err != nil {
		return Entry{}, err
	}
	return s.GetEntry(ctx, id)
}

// TrashEntry moves an entry to the trash (soft delete).
func (s *Store) TrashEntry(ctx context.Context, id string) (Entry, error) {
	res, err := s.db.ExecContext(ctx, `UPDATE entries SET deleted_at = ?, version = version + 1 WHERE id = ? AND deleted_at IS NULL`, s.timestamp(), id)
	if err := affected(res, err); err != nil {
		return Entry{}, err
	}
	return s.GetEntry(ctx, id)
}

// RestoreEntry takes an entry back out of the trash.
func (s *Store) RestoreEntry(ctx context.Context, id string) (Entry, error) {
	res, err := s.db.ExecContext(ctx, `UPDATE entries SET deleted_at = NULL, version = version + 1 WHERE id = ? AND deleted_at IS NOT NULL`, id)
	if err := affected(res, err); err != nil {
		return Entry{}, err
	}
	return s.GetEntry(ctx, id)
}

// DeleteEntry permanently deletes an entry that is already in the trash.
func (s *Store) DeleteEntry(ctx context.Context, id string) error {
	return s.purge(ctx, `id = ? AND deleted_at IS NOT NULL`, id)
}

// EmptyTrash permanently deletes every trashed entry.
func (s *Store) EmptyTrash(ctx context.Context) (int, error) {
	n, err := s.purgeCount(ctx, `deleted_at IS NOT NULL`)
	return n, err
}

// PurgeTrash permanently deletes entries trashed before cutoff.
func (s *Store) PurgeTrash(ctx context.Context, cutoff time.Time) (int, error) {
	return s.purgeCount(ctx, `deleted_at IS NOT NULL AND deleted_at < ?`, cutoff.UTC().Format(timeFormat))
}

func (s *Store) purge(ctx context.Context, where string, args ...any) error {
	n, err := s.purgeCount(ctx, where, args...)
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) purgeCount(ctx context.Context, where string, args ...any) (int, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `DELETE FROM entries_fts WHERE rowid IN (SELECT rowid FROM entries WHERE `+where+`)`, args...); err != nil {
		return 0, err
	}
	res, err := tx.ExecContext(ctx, `DELETE FROM entries WHERE `+where, args...)
	if err != nil {
		return 0, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return 0, err
	}
	return int(n), tx.Commit()
}

func affected(res sql.Result, err error) error {
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

// ftsQuery turns free text into a safe FTS5 query: every term is quoted
// (so operators and punctuation are literal) and prefix-matched, and all
// terms must match.
func ftsQuery(q string) string {
	var terms []string
	for _, f := range strings.Fields(q) {
		f = strings.ReplaceAll(f, `"`, "")
		if f == "" {
			continue
		}
		terms = append(terms, `"`+f+`"*`)
	}
	return strings.Join(terms, " ")
}

type cursor struct{ date, created, id string }

func (c cursor) encode() string {
	return base64.RawURLEncoding.EncodeToString([]byte(c.date + "|" + c.created + "|" + c.id))
}

func decodeCursor(s string) (cursor, bool) {
	b, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		return cursor{}, false
	}
	parts := strings.Split(string(b), "|")
	if len(parts) != 3 {
		return cursor{}, false
	}
	return cursor{parts[0], parts[1], parts[2]}, true
}

// ListEntries returns one page of entries, newest entry_date first, plus
// an opaque cursor for the next page ("" when there are no more).
func (s *Store) ListEntries(ctx context.Context, q EntryQuery) ([]EntrySummary, string, error) {
	v := &ValidationError{}
	if q.Limit <= 0 {
		q.Limit = DefaultLimit
	}
	if q.Limit > MaxLimit {
		q.Limit = MaxLimit
	}
	if q.From != "" && !ValidDate(q.From) {
		v.add("from", "must be a date in YYYY-MM-DD format")
	}
	if q.To != "" && !ValidDate(q.To) {
		v.add("to", "must be a date in YYYY-MM-DD format")
	}
	if q.MonthDay != "" && !monthDayRe.MatchString(q.MonthDay) {
		v.add("month_day", "must be MM-DD")
	}
	var cur cursor
	if q.Cursor != "" {
		var ok bool
		if cur, ok = decodeCursor(q.Cursor); !ok {
			v.add("cursor", "is invalid")
		}
	}
	if err := v.orNil(); err != nil {
		return nil, "", err
	}

	var where []string
	var args []any
	snippetCol := `''`
	from := `entries e`
	if fq := ftsQuery(q.Q); fq != "" {
		from = `entries e JOIN entries_fts f ON f.rowid = e.rowid`
		where = append(where, `entries_fts MATCH ?`)
		args = append(args, fq)
		snippetCol = `snippet(entries_fts, -1, char(2), char(3), '…', 24)`
	}
	if q.Trashed {
		where = append(where, `e.deleted_at IS NOT NULL`)
	} else {
		where = append(where, `e.deleted_at IS NULL`)
	}
	if q.Tag != "" {
		where = append(where, `EXISTS (SELECT 1 FROM entry_tags t WHERE t.entry_id = e.id AND t.tag = ?)`)
		args = append(args, NormalizeTag(q.Tag))
	}
	if q.Starred {
		where = append(where, `e.starred = 1`)
	}
	if q.From != "" {
		where = append(where, `e.entry_date >= ?`)
		args = append(args, q.From)
	}
	if q.To != "" {
		where = append(where, `e.entry_date <= ?`)
		args = append(args, q.To)
	}
	if q.MonthDay != "" {
		where = append(where, `substr(e.entry_date, 6) = ?`)
		args = append(args, q.MonthDay)
	}
	if q.Cursor != "" {
		where = append(where, `(e.entry_date, e.created_at, e.id) < (?, ?, ?)`)
		args = append(args, cur.date, cur.created, cur.id)
	}
	query := `SELECT ` + entryColumns + `, ` + snippetCol + ` FROM ` + from +
		` WHERE ` + strings.Join(where, " AND ") +
		` ORDER BY e.entry_date DESC, e.created_at DESC, e.id DESC LIMIT ?`
	args = append(args, q.Limit+1)

	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, "", err
	}
	defer rows.Close()
	out := []EntrySummary{}
	for rows.Next() {
		var snippet string
		e, err := scanEntry(rows, &snippet)
		if err != nil {
			return nil, "", err
		}
		out = append(out, EntrySummary{EntryMeta: e.EntryMeta, Excerpt: Excerpt(e.Body, 280), Snippet: snippet})
	}
	if err := rows.Err(); err != nil {
		return nil, "", err
	}
	next := ""
	if len(out) > q.Limit {
		out = out[:q.Limit]
		last := out[len(out)-1]
		next = cursor{last.EntryDate, last.CreatedAt, last.ID}.encode()
	}
	return out, next, nil
}

// TagCount is a tag and how many (non-trashed) entries use it.
type TagCount struct {
	Tag   string `json:"tag"`
	Count int    `json:"count"`
}

// Tags lists every tag in use, most-used first.
func (s *Store) Tags(ctx context.Context) ([]TagCount, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT t.tag, count(*) FROM entry_tags t JOIN entries e ON e.id = t.entry_id
		WHERE e.deleted_at IS NULL GROUP BY t.tag ORDER BY count(*) DESC, t.tag`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []TagCount{}
	for rows.Next() {
		var t TagCount
		if err := rows.Scan(&t.Tag, &t.Count); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}
