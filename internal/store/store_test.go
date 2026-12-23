package store

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func newTestStore(t *testing.T) *Store {
	t.Helper()
	s, err := OpenMemory(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	return s
}

// tick gives each write a distinct, increasing timestamp.
func tick(s *Store) {
	base := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	n := 0
	s.SetClock(func() time.Time { n++; return base.Add(time.Duration(n) * time.Second) })
}

func ptr[T any](v T) *T { return &v }

func mustCreate(t *testing.T, s *Store, in EntryInput) Entry {
	t.Helper()
	e, err := s.CreateEntry(context.Background(), in, "2026-12-01")
	if err != nil {
		t.Fatal(err)
	}
	return e
}

func TestCreateAndGetEntry(t *testing.T) {
	s := newTestStore(t)
	ctx := context.Background()
	e := mustCreate(t, s, EntryInput{Title: "First", Body: "Hello **world** - it is a nice day", Mood: ptr(4), Tags: []string{"#Work", "work", " Big Ideas "}})
	if e.ID == "" || e.Version != 1 || e.EntryDate != "2026-12-01" {
		t.Fatalf("unexpected entry %+v", e)
	}
	if got := strings.Join(e.Tags, ","); got != "big-ideas,work" {
		t.Errorf("tags = %q", got)
	}
	if e.WordCount != 8 { // First Hello world it is a nice day ("-" doesn't count)
		t.Errorf("word count = %d", e.WordCount)
	}
	got, err := s.GetEntry(ctx, e.ID)
	if err != nil || got.Body != e.Body || *got.Mood != 4 {
		t.Fatalf("get = %+v, %v", got, err)
	}
	if _, err := s.GetEntry(ctx, "nope"); !errors.Is(err, ErrNotFound) {
		t.Errorf("want ErrNotFound, got %v", err)
	}
}

func TestCreateEntryValidation(t *testing.T) {
	s := newTestStore(t)
	_, err := s.CreateEntry(context.Background(), EntryInput{EntryDate: "2026-13-01", Mood: ptr(9), Title: strings.Repeat("x", MaxTitleLen+1)}, "")
	var ve *ValidationError
	if !errors.As(err, &ve) {
		t.Fatalf("want ValidationError, got %v", err)
	}
	fields := map[string]bool{}
	for _, f := range ve.Fields {
		fields[f.Field] = true
	}
	for _, f := range []string{"entry_date", "mood", "title"} {
		if !fields[f] {
			t.Errorf("missing error for %s in %v", f, ve.Fields)
		}
	}
}

func TestUpdateEntryAndConflicts(t *testing.T) {
	s := newTestStore(t)
	ctx := context.Background()
	e := mustCreate(t, s, EntryInput{Body: "draft", Mood: ptr(2)})

	up, err := s.UpdateEntry(ctx, e.ID, EntryPatch{Body: ptr("final words here"), Mood: NullableInt{Set: true}, Tags: &[]string{"done"}}, 1)
	if err != nil {
		t.Fatal(err)
	}
	if up.Version != 2 || up.Body != "final words here" || up.Mood != nil || up.WordCount != 3 || up.Tags[0] != "done" {
		t.Fatalf("unexpected update %+v", up)
	}
	var ce *ConflictError
	if _, err := s.UpdateEntry(ctx, e.ID, EntryPatch{Body: ptr("stale")}, 1); !errors.As(err, &ce) || ce.CurrentVersion != 2 {
		t.Fatalf("want conflict at v2, got %v", err)
	}
	// expectedVersion 0 skips the check.
	if _, err := s.UpdateEntry(ctx, e.ID, EntryPatch{Starred: ptr(true)}, 0); err != nil {
		t.Fatal(err)
	}
	if _, err := s.UpdateEntry(ctx, "missing", EntryPatch{}, 0); !errors.Is(err, ErrNotFound) {
		t.Fatalf("want not found, got %v", err)
	}
	// The search index follows the update.
	items, _, err := s.ListEntries(ctx, EntryQuery{Q: "final"})
	if err != nil || len(items) != 1 {
		t.Fatalf("search after update: %v %v", items, err)
	}
	if items, _, _ := s.ListEntries(ctx, EntryQuery{Q: "draft"}); len(items) != 0 {
		t.Fatalf("stale text still indexed")
	}
}

func TestTrashRestoreDelete(t *testing.T) {
	s := newTestStore(t)
	ctx := context.Background()
	tick(s)
	e := mustCreate(t, s, EntryInput{Body: "to be trashed"})
	if _, err := s.TrashEntry(ctx, e.ID); err != nil {
		t.Fatal(err)
	}
	if items, _, _ := s.ListEntries(ctx, EntryQuery{}); len(items) != 0 {
		t.Fatal("trashed entry still listed")
	}
	if items, _, _ := s.ListEntries(ctx, EntryQuery{Trashed: true}); len(items) != 1 {
		t.Fatal("trashed entry not in trash")
	}
	if _, err := s.UpdateEntry(ctx, e.ID, EntryPatch{Body: ptr("x")}, 0); !errors.Is(err, ErrNotFound) {
		t.Fatal("editing a trashed entry should fail")
	}
	if _, err := s.RestoreEntry(ctx, e.ID); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteEntry(ctx, e.ID); !errors.Is(err, ErrNotFound) {
		t.Fatal("permanent delete must require the entry to be trashed first")
	}
	s.TrashEntry(ctx, e.ID)
	if err := s.DeleteEntry(ctx, e.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.GetEntry(ctx, e.ID); !errors.Is(err, ErrNotFound) {
		t.Fatal("entry not deleted")
	}

	old := mustCreate(t, s, EntryInput{Body: "old"})
	s.TrashEntry(ctx, old.ID)
	n, err := s.PurgeTrash(ctx, time.Date(2030, 1, 1, 0, 0, 0, 0, time.UTC))
	if err != nil || n != 1 {
		t.Fatalf("purge = %d, %v", n, err)
	}
	keep := mustCreate(t, s, EntryInput{Body: "keep"})
	s.TrashEntry(ctx, keep.ID)
	if n, _ := s.EmptyTrash(ctx); n != 1 {
		t.Fatalf("empty trash = %d", n)
	}
}

func TestListEntriesPaginationAndFilters(t *testing.T) {
	s := newTestStore(t)
	ctx := context.Background()
	tick(s)
	dates := []string{"2024-12-23", "2025-12-23", "2026-11-30", "2026-12-01", "2026-12-01", "2026-12-02"}
	for i, d := range dates {
		in := EntryInput{EntryDate: d, Body: "entry about coffee"}
		if i%2 == 0 {
			in.Tags = []string{"even"}
			in.Starred = true
		}
		mustCreate(t, s, in)
	}

	var all []EntrySummary
	cur := ""
	pages := 0
	for {
		items, next, err := s.ListEntries(ctx, EntryQuery{Limit: 4, Cursor: cur})
		if err != nil {
			t.Fatal(err)
		}
		all = append(all, items...)
		pages++
		if next == "" {
			break
		}
		cur = next
	}
	if pages != 2 || len(all) != len(dates) {
		t.Fatalf("pages=%d items=%d", pages, len(all))
	}
	for i := 1; i < len(all); i++ {
		a, b := all[i-1], all[i]
		if a.EntryDate < b.EntryDate || (a.EntryDate == b.EntryDate && a.CreatedAt < b.CreatedAt) {
			t.Fatalf("not sorted newest first at %d: %s/%s then %s/%s", i, a.EntryDate, a.CreatedAt, b.EntryDate, b.CreatedAt)
		}
	}

	check := func(name string, q EntryQuery, want int) {
		t.Helper()
		items, _, err := s.ListEntries(ctx, q)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if len(items) != want {
			t.Errorf("%s: got %d, want %d", name, len(items), want)
		}
	}
	check("tag", EntryQuery{Tag: "#Even"}, 3)
	check("starred", EntryQuery{Starred: true}, 3)
	check("range", EntryQuery{From: "2026-12-01", To: "2026-12-01"}, 2)
	check("on this day", EntryQuery{MonthDay: "12-23"}, 2)
	check("search prefix", EntryQuery{Q: "coff"}, 6)
	check("search miss", EntryQuery{Q: "tea"}, 0)
	check("search operators are literal", EntryQuery{Q: `"coffee" OR NOT (`}, 0)

	if _, _, err := s.ListEntries(ctx, EntryQuery{Cursor: "%%%"}); err == nil {
		t.Error("bad cursor accepted")
	}
	if _, _, err := s.ListEntries(ctx, EntryQuery{MonthDay: "13-01"}); err == nil {
		t.Error("bad month_day accepted")
	}
}

func TestSearchSnippetAndTags(t *testing.T) {
	s := newTestStore(t)
	ctx := context.Background()
	mustCreate(t, s, EntryInput{Body: "We hiked up the mountain and watched the sunrise.", Tags: []string{"travel"}})
	items, _, err := s.ListEntries(ctx, EntryQuery{Q: "mountain"})
	if err != nil || len(items) != 1 {
		t.Fatal(items, err)
	}
	if !strings.Contains(items[0].Snippet, SnippetStart+"mountain"+SnippetEnd) {
		t.Errorf("snippet = %q", items[0].Snippet)
	}
	// Tags are searchable too.
	if items, _, _ := s.ListEntries(ctx, EntryQuery{Q: "travel"}); len(items) != 1 {
		t.Error("tag not searchable")
	}
	tags, err := s.Tags(ctx)
	if err != nil || len(tags) != 1 || tags[0].Tag != "travel" || tags[0].Count != 1 {
		t.Fatalf("tags = %v, %v", tags, err)
	}
}

func TestStatsAndCalendar(t *testing.T) {
	s := newTestStore(t)
	ctx := context.Background()
	for _, d := range []string{"2026-11-01", "2026-11-02", "2026-11-03", "2026-12-20", "2026-12-21", "2026-12-22", "2026-12-22"} {
		mustCreate(t, s, EntryInput{EntryDate: d, Body: "one two", Mood: ptr(4)})
	}
	s.CreateNote(ctx, NoteInput{Body: "active"})
	st, err := s.Stats(ctx, "2026-12-23")
	if err != nil {
		t.Fatal(err)
	}
	if st.TotalEntries != 7 || st.TotalWords != 14 || st.DaysJournaled != 6 || st.EntriesThisMonth != 4 || st.ActiveNotes != 1 {
		t.Errorf("stats = %+v", st)
	}
	// Nothing yet on the 23rd, so the streak still counts through yesterday.
	if st.CurrentStreak != 3 || st.LongestStreak != 3 {
		t.Errorf("streaks = %d/%d", st.CurrentStreak, st.LongestStreak)
	}
	if st, _ := s.Stats(ctx, "2026-12-25"); st.CurrentStreak != 0 {
		t.Errorf("streak should be broken, got %d", st.CurrentStreak)
	}
	days, err := s.Calendar(ctx, "2026-12-01", "2026-12-31")
	if err != nil || len(days) != 3 || days[2].Count != 2 || *days[2].Mood != 4 || days[2].Words != 4 {
		t.Fatalf("calendar = %+v, %v", days, err)
	}
	if _, err := s.Calendar(ctx, "bad", "2026-12-31"); err == nil {
		t.Error("bad date accepted")
	}
}

func TestNotes(t *testing.T) {
	s := newTestStore(t)
	ctx := context.Background()
	tick(s)
	a, err := s.CreateNote(ctx, NoteInput{Title: "Groceries", Body: "- [ ] milk"})
	if err != nil {
		t.Fatal(err)
	}
	b, _ := s.CreateNote(ctx, NoteInput{Body: "Call mom", Color: "yellow"})
	if _, err := s.CreateNote(ctx, NoteInput{}); err == nil {
		t.Error("empty note accepted")
	}
	if _, err := s.CreateNote(ctx, NoteInput{Body: "x", Color: "chartreuse"}); err == nil {
		t.Error("bad color accepted")
	}
	// Pin the older note: it sorts first.
	if _, err := s.UpdateNote(ctx, a.ID, NotePatch{Pinned: ptr(true)}, a.Version); err != nil {
		t.Fatal(err)
	}
	notes, _ := s.ListNotes(ctx, NoteQuery{})
	if len(notes) != 2 || notes[0].ID != a.ID {
		t.Fatalf("order = %v", notes)
	}
	var ce *ConflictError
	if _, err := s.UpdateNote(ctx, a.ID, NotePatch{Title: ptr("x")}, 1); !errors.As(err, &ce) {
		t.Fatal("want conflict")
	}
	if notes, _ := s.ListNotes(ctx, NoteQuery{Q: "mom"}); len(notes) != 1 || notes[0].ID != b.ID {
		t.Fatal("search failed")
	}
	if notes, _ := s.ListNotes(ctx, NoteQuery{Q: "%"}); len(notes) != 0 {
		t.Fatal("LIKE wildcard not escaped")
	}
	s.UpdateNote(ctx, b.ID, NotePatch{Archived: ptr(true)}, 0)
	if notes, _ := s.ListNotes(ctx, NoteQuery{Archived: true}); len(notes) != 1 {
		t.Fatal("archive failed")
	}
	if err := s.DeleteNote(ctx, b.ID); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteNote(ctx, b.ID); !errors.Is(err, ErrNotFound) {
		t.Fatal("double delete should be not found")
	}
}

func TestExportImportRoundTrip(t *testing.T) {
	src := newTestStore(t)
	ctx := context.Background()
	mustCreate(t, src, EntryInput{EntryDate: "2026-12-01", Title: "Day one", Body: "Hello", Mood: ptr(5), Tags: []string{"a"}, Starred: true})
	trashed := mustCreate(t, src, EntryInput{Body: "gone"})
	src.TrashEntry(ctx, trashed.ID)
	src.CreateNote(ctx, NoteInput{Title: "Now", Body: "focus"})

	ex, err := src.Export(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(ex.Entries) != 1 || len(ex.Notes) != 1 {
		t.Fatalf("export = %+v", ex)
	}
	var md bytes.Buffer
	if err := WriteMarkdown(&md, ex); err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"## Tuesday, December 1, 2026 — Day one", "Mood: great", "#a", "# Current notes", "## Now"} {
		if !strings.Contains(md.String(), want) {
			t.Errorf("markdown missing %q:\n%s", want, md.String())
		}
	}

	dst := newTestStore(t)
	res, err := dst.Import(ctx, ex)
	if err != nil || res.EntriesImported != 1 || res.NotesImported != 1 {
		t.Fatalf("import = %+v, %v", res, err)
	}
	got, err := dst.GetEntry(ctx, ex.Entries[0].ID)
	if err != nil || got.CreatedAt != ex.Entries[0].CreatedAt || got.Title != "Day one" {
		t.Fatalf("imported entry = %+v, %v", got, err)
	}
	// Idempotent.
	if res, _ := dst.Import(ctx, ex); res.Skipped != 2 || res.EntriesImported != 0 {
		t.Fatalf("re-import = %+v", res)
	}
	if _, err := dst.Import(ctx, Export{Format: "other"}); err == nil {
		t.Fatal("wrong format accepted")
	}
}

func TestExcerptAndNormalize(t *testing.T) {
	if got := Excerpt("# Title\n\n- [x] **done** [link](http://x)\n> quote", 100); got != "Title done link quote" {
		t.Errorf("excerpt = %q", got)
	}
	long := strings.Repeat("word ", 100)
	if got := Excerpt(long, 50); !strings.HasSuffix(got, "…") || len([]rune(got)) > 51 {
		t.Errorf("long excerpt = %q", got)
	}
	for in, want := range map[string]string{"#Hello World": "hello-world", "  ": "", "c++!": "c", "Ünïcode": "ünïcode"} {
		if got := NormalizeTag(in); got != want {
			t.Errorf("NormalizeTag(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestManagerPerUserIsolation(t *testing.T) {
	dir := t.TempDir()
	m, err := NewManager(dir, time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	alice, relA, err := m.Acquire(ctx, "alice")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := alice.CreateEntry(ctx, EntryInput{Body: "alice's secret"}, "2026-12-01"); err != nil {
		t.Fatal(err)
	}
	relA()
	bob, relB, _ := m.Acquire(ctx, "bob")
	items, _, _ := bob.ListEntries(ctx, EntryQuery{})
	relB()
	if len(items) != 0 {
		t.Fatal("bob can see alice's entries")
	}
	if m.UserDir("alice") == m.UserDir("bob") || strings.Contains(m.UserDir("alice"), "alice") {
		t.Fatal("user dirs must be distinct and not reveal the user ID")
	}
	if _, err := os.Stat(filepath.Join(m.UserDir("alice"), "journal.db")); err != nil {
		t.Fatal(err)
	}
	time.Sleep(5 * time.Millisecond)
	m.reap()
	if m.OpenCount() != 0 {
		t.Fatalf("idle stores not closed: %d", m.OpenCount())
	}
	// Reopening reads the persisted data.
	alice, relA, _ = m.Acquire(ctx, "alice")
	defer relA()
	if items, _, _ := alice.ListEntries(ctx, EntryQuery{Q: "secret"}); len(items) != 1 {
		t.Fatal("data not persisted")
	}
	if _, _, err := m.Acquire(ctx, ""); err == nil {
		t.Fatal("empty user accepted")
	}
	m.CloseAll()
}
