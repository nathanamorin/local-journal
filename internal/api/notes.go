package api

import (
	"errors"
	"net/http"

	"github.com/labstack/echo/v4"

	"github.com/nathanamorin/local-journal/internal/store"
)

func (s *server) listNotes(c echo.Context, st *store.Store) error {
	archived, err := queryBool(c, "archived")
	if err != nil {
		return err
	}
	notes, err := st.ListNotes(c.Request().Context(), store.NoteQuery{Archived: archived, Q: c.QueryParam("q")})
	if err != nil {
		return err
	}
	return c.JSON(http.StatusOK, list[store.Note]{Items: notes})
}

func (s *server) createNote(c echo.Context, st *store.Store) error {
	var in store.NoteInput
	if err := decodeJSON(c, &in); err != nil {
		return err
	}
	in.CreatedAt, in.UpdatedAt = "", ""
	ctx := c.Request().Context()
	if in.ID != "" {
		if _, err := st.GetNote(ctx, in.ID); err == nil {
			return problem(http.StatusConflict, "already_exists", "A note with this ID already exists.")
		}
	}
	n, err := st.CreateNote(ctx, in)
	if err != nil {
		return err
	}
	c.Response().Header().Set("Location", Prefix+"/notes/"+n.ID)
	return writeVersioned(c, http.StatusCreated, n.Version, n)
}

func (s *server) getNote(c echo.Context, st *store.Store) error {
	n, err := st.GetNote(c.Request().Context(), c.Param("id"))
	if err != nil {
		return err
	}
	return writeVersioned(c, http.StatusOK, n.Version, n)
}

func (s *server) updateNote(c echo.Context, st *store.Store) error {
	version, err := ifMatch(c)
	if err != nil {
		return err
	}
	m, err := patchFields(c, "title", "body", "color", "pinned", "archived")
	if err != nil {
		return err
	}
	var p store.NotePatch
	if err := errors.Join(
		field(m, "title", &p.Title),
		field(m, "body", &p.Body),
		field(m, "color", &p.Color),
		field(m, "pinned", &p.Pinned),
		field(m, "archived", &p.Archived),
	); err != nil {
		return firstProblem(err)
	}
	n, err := st.UpdateNote(c.Request().Context(), c.Param("id"), p, version)
	if err != nil {
		return err
	}
	return writeVersioned(c, http.StatusOK, n.Version, n)
}

func (s *server) deleteNote(c echo.Context, st *store.Store) error {
	ctx := c.Request().Context()
	id := c.Param("id")
	if version, err := ifMatch(c); err != nil {
		return err
	} else if version > 0 {
		cur, err := st.GetNote(ctx, id)
		if err != nil {
			return err
		}
		if cur.Version != version {
			return &store.ConflictError{CurrentVersion: cur.Version}
		}
	}
	if err := st.DeleteNote(ctx, id); err != nil {
		return err
	}
	return c.NoContent(http.StatusNoContent)
}
