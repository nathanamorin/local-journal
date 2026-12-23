package store

import (
	"context"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"
)

// ExportFormat identifies a JSON export file.
const ExportFormat = "local-journal"

// Export is a complete, re-importable copy of a user's journal.
type Export struct {
	Format     string  `json:"format"`
	Version    int     `json:"version"`
	ExportedAt string  `json:"exported_at"`
	Entries    []Entry `json:"entries"`
	Notes      []Note  `json:"notes"`
}

// Export returns every non-trashed entry (oldest first) and every note.
func (s *Store) Export(ctx context.Context) (Export, error) {
	out := Export{Format: ExportFormat, Version: 1, ExportedAt: s.timestamp(), Entries: []Entry{}, Notes: []Note{}}
	rows, err := s.db.QueryContext(ctx, `SELECT `+entryColumns+` FROM entries e WHERE e.deleted_at IS NULL
		ORDER BY e.entry_date, e.created_at, e.id`)
	if err != nil {
		return Export{}, err
	}
	defer rows.Close()
	for rows.Next() {
		e, err := scanEntry(rows)
		if err != nil {
			return Export{}, err
		}
		out.Entries = append(out.Entries, e)
	}
	if err := rows.Err(); err != nil {
		return Export{}, err
	}
	for _, archived := range []bool{false, true} {
		notes, err := s.ListNotes(ctx, NoteQuery{Archived: archived})
		if err != nil {
			return Export{}, err
		}
		out.Notes = append(out.Notes, notes...)
	}
	return out, nil
}

var moodNames = map[int]string{1: "awful", 2: "bad", 3: "okay", 4: "good", 5: "great"}

// WriteMarkdown renders an export as a single human-readable Markdown file.
func WriteMarkdown(w io.Writer, ex Export) error {
	var b strings.Builder
	b.WriteString("# Journal\n\n")
	fmt.Fprintf(&b, "_Exported %s · %d entries_\n", ex.ExportedAt[:10], len(ex.Entries))
	for _, e := range ex.Entries {
		b.WriteString("\n---\n\n")
		d, _ := time.Parse(dateFormat, e.EntryDate)
		heading := d.Format("Monday, January 2, 2006")
		if e.Title != "" {
			heading += " — " + e.Title
		}
		fmt.Fprintf(&b, "## %s\n\n", heading)
		var meta []string
		if e.Mood != nil {
			meta = append(meta, "Mood: "+moodNames[*e.Mood])
		}
		if len(e.Tags) > 0 {
			meta = append(meta, "Tags: #"+strings.Join(e.Tags, " #"))
		}
		if e.Starred {
			meta = append(meta, "★ Starred")
		}
		if len(meta) > 0 {
			fmt.Fprintf(&b, "_%s_\n\n", strings.Join(meta, " · "))
		}
		b.WriteString(strings.TrimSpace(e.Body))
		b.WriteString("\n")
	}
	if len(ex.Notes) > 0 {
		b.WriteString("\n---\n\n# Current notes\n")
		for _, n := range ex.Notes {
			title := n.Title
			if title == "" {
				title = "Untitled note"
			}
			if n.Archived {
				title += " (archived)"
			}
			fmt.Fprintf(&b, "\n## %s\n\n%s\n", title, strings.TrimSpace(n.Body))
		}
	}
	_, err := io.WriteString(w, b.String())
	return err
}

// ImportResult reports what an import did.
type ImportResult struct {
	EntriesImported int `json:"entries_imported"`
	NotesImported   int `json:"notes_imported"`
	Skipped         int `json:"skipped"`
}

func validTimestamp(s string) string {
	if t, err := time.Parse(time.RFC3339Nano, s); err == nil {
		return t.UTC().Format(timeFormat)
	}
	return ""
}

// Import adds the entries and notes from a JSON export. Records whose ID
// already exists are skipped, so importing the same file twice is safe.
func (s *Store) Import(ctx context.Context, ex Export) (ImportResult, error) {
	if ex.Format != ExportFormat {
		return ImportResult{}, &ValidationError{Fields: []FieldError{{Field: "format", Message: fmt.Sprintf("must be %q", ExportFormat)}}}
	}
	var res ImportResult
	for _, e := range ex.Entries {
		if e.ID != "" {
			if _, err := s.GetEntry(ctx, e.ID); err == nil {
				res.Skipped++
				continue
			}
		}
		_, err := s.CreateEntry(ctx, EntryInput{
			ID: e.ID, Title: e.Title, Body: e.Body, EntryDate: e.EntryDate, Mood: e.Mood, Starred: e.Starred, Tags: e.Tags,
			CreatedAt: validTimestamp(e.CreatedAt), UpdatedAt: validTimestamp(e.UpdatedAt),
		}, "")
		var ve *ValidationError
		if errors.As(err, &ve) {
			res.Skipped++
			continue
		}
		if err != nil {
			return res, err
		}
		res.EntriesImported++
	}
	for _, n := range ex.Notes {
		if n.ID != "" {
			if _, err := s.GetNote(ctx, n.ID); err == nil {
				res.Skipped++
				continue
			}
		}
		_, err := s.CreateNote(ctx, NoteInput{
			ID: n.ID, Title: n.Title, Body: n.Body, Color: n.Color, Pinned: n.Pinned, Archived: n.Archived,
			CreatedAt: validTimestamp(n.CreatedAt), UpdatedAt: validTimestamp(n.UpdatedAt),
		})
		var ve *ValidationError
		if errors.As(err, &ve) {
			res.Skipped++
			continue
		}
		if err != nil {
			return res, err
		}
		res.NotesImported++
	}
	return res, nil
}
