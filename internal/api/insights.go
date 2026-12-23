package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"time"

	"github.com/labstack/echo/v4"

	"github.com/nathanamorin/local-journal/internal/store"
)

func (s *server) listTags(c echo.Context, st *store.Store) error {
	tags, err := st.Tags(c.Request().Context())
	if err != nil {
		return err
	}
	return c.JSON(http.StatusOK, list[store.TagCount]{Items: tags})
}

// calendar returns per-day summaries; from/to default to the current month.
func (s *server) calendar(c echo.Context, st *store.Store) error {
	from, to := c.QueryParam("from"), c.QueryParam("to")
	if from == "" && to == "" {
		t, _ := time.Parse("2006-01-02", s.today(c))
		first := time.Date(t.Year(), t.Month(), 1, 0, 0, 0, 0, time.UTC)
		from, to = first.Format("2006-01-02"), first.AddDate(0, 1, -1).Format("2006-01-02")
	}
	if f, ferr := time.Parse("2006-01-02", from); ferr == nil {
		if t, terr := time.Parse("2006-01-02", to); terr == nil && (t.Before(f) || t.Sub(f) > 366*24*time.Hour) {
			return invalid("to", "must be on or after from, and at most a year later")
		}
	}
	days, err := st.Calendar(c.Request().Context(), from, to)
	if err != nil {
		return err
	}
	return c.JSON(http.StatusOK, map[string]any{"from": from, "to": to, "days": days})
}

func (s *server) stats(c echo.Context, st *store.Store) error {
	stats, err := st.Stats(c.Request().Context(), s.today(c))
	if err != nil {
		return err
	}
	return c.JSON(http.StatusOK, stats)
}

func (s *server) export(c echo.Context, st *store.Store) error {
	format := c.QueryParam("format")
	if format == "" {
		format = "json"
	}
	if format != "json" && format != "markdown" {
		return invalid("format", "must be json or markdown")
	}
	ex, err := st.Export(c.Request().Context())
	if err != nil {
		return err
	}
	name := "journal-" + s.today(c)
	h := c.Response().Header()
	if format == "markdown" {
		var buf bytes.Buffer
		if err := store.WriteMarkdown(&buf, ex); err != nil {
			return err
		}
		h.Set("Content-Disposition", `attachment; filename="`+name+`.md"`)
		return c.Blob(http.StatusOK, "text/markdown; charset=utf-8", buf.Bytes())
	}
	body, err := json.MarshalIndent(ex, "", "  ")
	if err != nil {
		return err
	}
	h.Set("Content-Disposition", `attachment; filename="`+name+`.json"`)
	return c.Blob(http.StatusOK, echo.MIMEApplicationJSON, body)
}

func (s *server) importData(c echo.Context, st *store.Store) error {
	var ex store.Export
	if err := decodeJSON(c, &ex); err != nil {
		return err
	}
	res, err := st.Import(c.Request().Context(), ex)
	if err != nil {
		return err
	}
	return c.JSON(http.StatusOK, res)
}
