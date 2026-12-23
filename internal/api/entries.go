package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"github.com/labstack/echo/v4"

	"github.com/nathanamorin/local-journal/internal/store"
)

func (s *server) listEntries(c echo.Context, st *store.Store) error {
	q := store.EntryQuery{
		Q:        c.QueryParam("q"),
		Tag:      c.QueryParam("tag"),
		From:     c.QueryParam("from"),
		To:       c.QueryParam("to"),
		MonthDay: c.QueryParam("month_day"),
		Cursor:   c.QueryParam("cursor"),
	}
	var err error
	if q.Starred, err = queryBool(c, "starred"); err != nil {
		return err
	}
	if q.Trashed, err = queryBool(c, "trashed"); err != nil {
		return err
	}
	if l := c.QueryParam("limit"); l != "" {
		if q.Limit, err = strconv.Atoi(l); err != nil || q.Limit < 1 || q.Limit > store.MaxLimit {
			return invalid("limit", "must be an integer from 1 to "+strconv.Itoa(store.MaxLimit))
		}
	}
	if q.Trashed {
		// Entries stay in the trash for 30 days.
		if _, err := st.PurgeTrash(c.Request().Context(), s.cfg.Now().Add(-store.TrashRetention)); err != nil {
			return err
		}
	}
	items, next, err := st.ListEntries(c.Request().Context(), q)
	if err != nil {
		return err
	}
	resp := list[store.EntrySummary]{Items: items}
	if next != "" {
		resp.NextCursor = &next
	}
	return c.JSON(http.StatusOK, resp)
}

func (s *server) createEntry(c echo.Context, st *store.Store) error {
	var in store.EntryInput
	if err := decodeJSON(c, &in); err != nil {
		return err
	}
	// Server-managed fields (honored only by import).
	in.CreatedAt, in.UpdatedAt = "", ""
	ctx := c.Request().Context()
	if in.ID != "" {
		// Client-chosen IDs make offline retries safe: a replayed create
		// reports the existing entry instead of duplicating it.
		if _, err := st.GetEntry(ctx, in.ID); err == nil {
			return problem(http.StatusConflict, "already_exists", "An entry with this ID already exists.")
		}
	}
	e, err := st.CreateEntry(ctx, in, s.today(c))
	if err != nil {
		return err
	}
	c.Response().Header().Set("Location", Prefix+"/entries/"+e.ID)
	return writeVersioned(c, http.StatusCreated, e.Version, e)
}

func (s *server) getEntry(c echo.Context, st *store.Store) error {
	e, err := st.GetEntry(c.Request().Context(), c.Param("id"))
	if err != nil {
		return err
	}
	return writeVersioned(c, http.StatusOK, e.Version, e)
}

func (s *server) updateEntry(c echo.Context, st *store.Store) error {
	version, err := ifMatch(c)
	if err != nil {
		return err
	}
	m, err := patchFields(c, "title", "body", "entry_date", "mood", "starred", "tags")
	if err != nil {
		return err
	}
	var p store.EntryPatch
	if err := errors.Join(
		field(m, "title", &p.Title),
		field(m, "body", &p.Body),
		field(m, "entry_date", &p.EntryDate),
		field(m, "starred", &p.Starred),
		field(m, "tags", &p.Tags),
	); err != nil {
		return firstProblem(err)
	}
	if raw, ok := m["mood"]; ok {
		p.Mood.Set = true
		if string(raw) != "null" {
			var mood int
			if err := json.Unmarshal(raw, &mood); err != nil {
				return invalid("mood", "must be an integer from 1 to 5, or null")
			}
			p.Mood.Value = &mood
		}
	}
	e, err := st.UpdateEntry(c.Request().Context(), c.Param("id"), p, version)
	if err != nil {
		return err
	}
	return writeVersioned(c, http.StatusOK, e.Version, e)
}

// firstProblem unwraps errors.Join to the first *Problem.
func firstProblem(err error) error {
	if j, ok := err.(interface{ Unwrap() []error }); ok {
		for _, e := range j.Unwrap() {
			if e != nil {
				return e
			}
		}
	}
	return err
}

// deleteEntry moves an entry to the trash (200 with the trashed entry, so
// a client can offer Undo), or with ?permanent=true deletes an entry that
// is already in the trash (204).
func (s *server) deleteEntry(c echo.Context, st *store.Store) error {
	permanent, err := queryBool(c, "permanent")
	if err != nil {
		return err
	}
	ctx := c.Request().Context()
	id := c.Param("id")
	if version, err := ifMatch(c); err != nil {
		return err
	} else if version > 0 {
		cur, err := st.GetEntry(ctx, id)
		if err != nil {
			return err
		}
		if cur.Version != version {
			return &store.ConflictError{CurrentVersion: cur.Version}
		}
	}
	if permanent {
		if err := st.DeleteEntry(ctx, id); err != nil {
			if errors.Is(err, store.ErrNotFound) {
				if _, gerr := st.GetEntry(ctx, id); gerr == nil {
					return problem(http.StatusConflict, "not_in_trash", "Move the entry to the trash before deleting it permanently.")
				}
			}
			return err
		}
		return c.NoContent(http.StatusNoContent)
	}
	e, err := st.TrashEntry(ctx, id)
	if err != nil {
		return err
	}
	return writeVersioned(c, http.StatusOK, e.Version, e)
}

func (s *server) restoreEntry(c echo.Context, st *store.Store) error {
	e, err := st.RestoreEntry(c.Request().Context(), c.Param("id"))
	if err != nil {
		return err
	}
	return writeVersioned(c, http.StatusOK, e.Version, e)
}

func (s *server) emptyTrash(c echo.Context, st *store.Store) error {
	n, err := st.EmptyTrash(c.Request().Context())
	if err != nil {
		return err
	}
	return c.JSON(http.StatusOK, map[string]int{"deleted": n})
}
