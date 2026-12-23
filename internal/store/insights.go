package store

import (
	"context"
	"database/sql"
	"time"
)

// CalendarDay summarizes one day that has entries.
type CalendarDay struct {
	Date  string   `json:"date"`
	Count int      `json:"count"`
	Words int      `json:"words"`
	Mood  *float64 `json:"mood"` // average mood of the day's entries that have one
}

// Calendar returns per-day summaries for days with entries in [from, to].
func (s *Store) Calendar(ctx context.Context, from, to string) ([]CalendarDay, error) {
	v := &ValidationError{}
	if !ValidDate(from) {
		v.add("from", "must be a date in YYYY-MM-DD format")
	}
	if !ValidDate(to) {
		v.add("to", "must be a date in YYYY-MM-DD format")
	}
	if err := v.orNil(); err != nil {
		return nil, err
	}
	rows, err := s.db.QueryContext(ctx, `SELECT entry_date, count(*), sum(word_count), avg(mood) FROM entries
		WHERE deleted_at IS NULL AND entry_date BETWEEN ? AND ? GROUP BY entry_date ORDER BY entry_date`, from, to)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []CalendarDay{}
	for rows.Next() {
		var d CalendarDay
		var mood sql.NullFloat64
		if err := rows.Scan(&d.Date, &d.Count, &d.Words, &mood); err != nil {
			return nil, err
		}
		if mood.Valid {
			m := mood.Float64
			d.Mood = &m
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

// Stats are headline numbers about a user's journal.
type Stats struct {
	TotalEntries     int     `json:"total_entries"`
	TotalWords       int     `json:"total_words"`
	DaysJournaled    int     `json:"days_journaled"`
	CurrentStreak    int     `json:"current_streak"`
	LongestStreak    int     `json:"longest_streak"`
	EntriesThisMonth int     `json:"entries_this_month"`
	FirstEntryDate   *string `json:"first_entry_date"`
	ActiveNotes      int     `json:"active_notes"`
}

// Stats computes journal statistics relative to today (YYYY-MM-DD in the
// user's time zone). The current streak counts consecutive days with an
// entry ending today, or yesterday if nothing has been written yet today.
func (s *Store) Stats(ctx context.Context, today string) (Stats, error) {
	t, err := time.Parse(dateFormat, today)
	if err != nil {
		return Stats{}, &ValidationError{Fields: []FieldError{{Field: "today", Message: "must be a date in YYYY-MM-DD format"}}}
	}
	var st Stats
	if err := s.db.QueryRowContext(ctx, `SELECT count(*), COALESCE(sum(word_count), 0),
		count(DISTINCT entry_date), count(CASE WHEN substr(entry_date, 1, 7) = ? THEN 1 END)
		FROM entries WHERE deleted_at IS NULL`, today[:7]).
		Scan(&st.TotalEntries, &st.TotalWords, &st.DaysJournaled, &st.EntriesThisMonth); err != nil {
		return Stats{}, err
	}
	if err := s.db.QueryRowContext(ctx, `SELECT count(*) FROM notes WHERE archived = 0`).Scan(&st.ActiveNotes); err != nil {
		return Stats{}, err
	}

	rows, err := s.db.QueryContext(ctx, `SELECT DISTINCT entry_date FROM entries WHERE deleted_at IS NULL ORDER BY entry_date`)
	if err != nil {
		return Stats{}, err
	}
	defer rows.Close()
	var days []time.Time
	for rows.Next() {
		var d string
		if err := rows.Scan(&d); err != nil {
			return Stats{}, err
		}
		if pd, err := time.Parse(dateFormat, d); err == nil {
			days = append(days, pd)
		}
	}
	if err := rows.Err(); err != nil {
		return Stats{}, err
	}
	if len(days) > 0 {
		first := days[0].Format(dateFormat)
		st.FirstEntryDate = &first
	}
	st.CurrentStreak, st.LongestStreak = streaks(days, t)
	return st, nil
}

// streaks computes the current and longest runs of consecutive days in
// days (sorted ascending, unique).
func streaks(days []time.Time, today time.Time) (current, longest int) {
	run := 0
	for i, d := range days {
		if i > 0 && d.Sub(days[i-1]) == 24*time.Hour {
			run++
		} else {
			run = 1
		}
		longest = max(longest, run)
	}
	// Walk back from today (or yesterday) while each day has an entry.
	have := make(map[string]bool, len(days))
	for _, d := range days {
		have[d.Format(dateFormat)] = true
	}
	day := today
	if !have[day.Format(dateFormat)] {
		day = day.AddDate(0, 0, -1)
	}
	for have[day.Format(dateFormat)] {
		current++
		day = day.AddDate(0, 0, -1)
	}
	return current, longest
}
