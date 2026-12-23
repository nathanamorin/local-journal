package api

import (
	"io/fs"
	"net/http"
	"path"
	"strings"

	"github.com/labstack/echo/v4"
)

// spaHandler serves the built single-page app, falling back to index.html
// for client-side routes.
func spaHandler(static fs.FS) echo.HandlerFunc {
	files := http.FileServer(http.FS(static))
	return func(c echo.Context) error {
		rel := strings.TrimPrefix(path.Clean("/"+c.Param("*")), "/")
		h := c.Response().Header()
		info, err := fs.Stat(static, rel)
		if rel == "" || rel == "index.html" || err != nil || info.IsDir() {
			index, err := fs.ReadFile(static, "index.html")
			if err != nil {
				return echo.NewHTTPError(http.StatusNotFound, "the web UI has not been built")
			}
			// Always revalidate so a deploy is picked up.
			h.Set("Cache-Control", "no-cache")
			return c.HTMLBlob(http.StatusOK, index)
		}
		switch {
		case strings.HasPrefix(rel, "assets/"):
			// Vite content-hashes these file names.
			h.Set("Cache-Control", "public, max-age=31536000, immutable")
		case rel == "sw.js" || rel == "index.html":
			h.Set("Cache-Control", "no-cache")
		case rel == "manifest.webmanifest":
			h.Set("Content-Type", "application/manifest+json")
			h.Set("Cache-Control", "no-cache")
		default:
			h.Set("Cache-Control", "public, max-age=3600")
		}
		r := c.Request().Clone(c.Request().Context())
		r.URL.Path = "/" + rel
		files.ServeHTTP(c.Response(), r)
		return nil
	}
}
