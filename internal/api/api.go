// Package api is local-journal's HTTP API (under /api/v1) plus the static
// single-page app.
//
// Conventions:
//   - JSON in and out; errors are RFC 9457 problem+json with a stable "code".
//   - Lists are {"items": [...], "next_cursor": "..."} with opaque cursors.
//   - Mutable resources carry a "version"; responses send it as a strong
//     ETag, and PATCH/DELETE honor If-Match (412 on mismatch) so concurrent
//     edits from two devices can't silently overwrite each other.
//   - PATCH is a partial update: only the fields present are changed.
package api

import (
	_ "embed"
	"io/fs"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/labstack/echo/v4"
	"github.com/labstack/echo/v4/middleware"

	"github.com/nathanamorin/local-journal/internal/identity"
	"github.com/nathanamorin/local-journal/internal/store"
)

// Prefix is where the API is mounted.
const Prefix = "/api/v1"

//go:embed openapi.yaml
var openAPISpec []byte

// Config configures the API.
type Config struct {
	// DevUser, when set, is assumed for requests without an identity
	// header. Local development only.
	DevUser string
	// Profiles looks up display names/pictures; optional.
	Profiles *identity.ProfileFetcher
	// PictureTemplate is a profile picture URL template ({sub} = user ID).
	PictureTemplate string
	// Location is the time zone used for "today" when a client doesn't say.
	Location *time.Location
	// Now overrides the clock (tests).
	Now func() time.Time
}

type server struct {
	cfg    Config
	stores *store.Manager
}

// New builds the HTTP handler. static is the built frontend (may be empty).
func New(cfg Config, stores *store.Manager, static fs.FS) *echo.Echo {
	if cfg.Location == nil {
		cfg.Location = time.Local
	}
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	s := &server{cfg: cfg, stores: stores}

	e := echo.New()
	e.HideBanner = true
	e.HidePort = true
	e.HTTPErrorHandler = errorHandler
	e.Use(middleware.Recover())
	e.Use(accessLog)
	e.Use(securityHeaders)

	e.GET("/healthz", func(c echo.Context) error {
		return c.JSON(http.StatusOK, map[string]string{"status": "ok"})
	})

	isImport := func(c echo.Context) bool { return c.Request().URL.Path == Prefix+"/import" }
	g := e.Group(Prefix, s.authenticate, sameOriginWrites,
		// Imports (a whole exported journal) get a higher body limit.
		middleware.BodyLimitWithConfig(middleware.BodyLimitConfig{Limit: "2M", Skipper: isImport}),
		middleware.BodyLimitWithConfig(middleware.BodyLimitConfig{Limit: "25M", Skipper: func(c echo.Context) bool { return !isImport(c) }}))
	g.GET("/openapi.yaml", func(c echo.Context) error {
		return c.Blob(http.StatusOK, "application/yaml", openAPISpec)
	})
	g.GET("/me", s.me)

	g.GET("/entries", s.withStore(s.listEntries))
	g.POST("/entries", s.withStore(s.createEntry))
	g.GET("/entries/:id", s.withStore(s.getEntry))
	g.PATCH("/entries/:id", s.withStore(s.updateEntry))
	g.DELETE("/entries/:id", s.withStore(s.deleteEntry))
	g.POST("/entries/:id/restore", s.withStore(s.restoreEntry))
	g.DELETE("/trash", s.withStore(s.emptyTrash))

	g.GET("/tags", s.withStore(s.listTags))
	g.GET("/calendar", s.withStore(s.calendar))
	g.GET("/stats", s.withStore(s.stats))

	g.GET("/notes", s.withStore(s.listNotes))
	g.POST("/notes", s.withStore(s.createNote))
	g.GET("/notes/:id", s.withStore(s.getNote))
	g.PATCH("/notes/:id", s.withStore(s.updateNote))
	g.DELETE("/notes/:id", s.withStore(s.deleteNote))

	g.GET("/export", s.withStore(s.export))
	g.POST("/import", s.withStore(s.importData))

	// Unknown API paths are a JSON 404, never the SPA.
	e.Any(Prefix+"/*", func(c echo.Context) error { return echo.ErrNotFound })
	e.Any("/api/*", func(c echo.Context) error { return echo.ErrNotFound })

	if static != nil {
		e.GET("/*", spaHandler(static))
	}
	return e
}

// authenticate trusts the identity oauth2-proxy injects via Istio
// ext_authz once a request has passed the Pocket ID SSO gate. It fails
// closed: no header, no access. The header is only trustworthy because the
// namespace's NetworkPolicy admits ingress solely from the Istio Gateway.
func (s *server) authenticate(next echo.HandlerFunc) echo.HandlerFunc {
	return func(c echo.Context) error {
		user := strings.TrimSpace(c.Request().Header.Get(identity.UserHeader))
		if user == "" {
			user = s.cfg.DevUser
		}
		if user == "" {
			return problem(http.StatusUnauthorized, "unauthenticated", "Missing SSO identity; sign in again.")
		}
		if len(user) > 256 {
			return badRequest("invalid identity")
		}
		c.Set("user", user)
		return next(c)
	}
}

func userID(c echo.Context) string {
	u, _ := c.Get("user").(string)
	return u
}

// sameOriginWrites rejects state-changing requests that a browser marks
// as cross-site (CSRF defense in depth on top of the SSO cookie's
// SameSite policy), and requires JSON bodies so a plain HTML form can't
// submit to the API.
func sameOriginWrites(next echo.HandlerFunc) echo.HandlerFunc {
	return func(c echo.Context) error {
		r := c.Request()
		switch r.Method {
		case http.MethodGet, http.MethodHead, http.MethodOptions:
			return next(c)
		}
		if site := r.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" && site != "none" {
			return problem(http.StatusForbidden, "cross_site", "Cross-site requests are not allowed.")
		}
		if r.ContentLength != 0 || r.Header.Get(echo.HeaderContentType) != "" {
			ct := r.Header.Get(echo.HeaderContentType)
			if !strings.HasPrefix(ct, echo.MIMEApplicationJSON) && !strings.HasPrefix(ct, "application/merge-patch+json") {
				return problem(http.StatusUnsupportedMediaType, "unsupported_media_type", "Send a JSON body (Content-Type: application/json).")
			}
		}
		return next(c)
	}
}

func securityHeaders(next echo.HandlerFunc) echo.HandlerFunc {
	return func(c echo.Context) error {
		h := c.Response().Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "same-origin")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		h.Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "+
			"img-src 'self' data: blob: https:; connect-src 'self'; font-src 'self'; manifest-src 'self'; worker-src 'self'; "+
			"object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'")
		if strings.HasPrefix(c.Request().URL.Path, "/api/") {
			// Journal data is private: never let shared caches keep it.
			h.Set("Cache-Control", "private, no-cache")
		}
		return next(c)
	}
}

// accessLog logs method, route, status and latency. Query strings are
// deliberately not logged: they can contain search terms from a journal.
func accessLog(next echo.HandlerFunc) echo.HandlerFunc {
	return func(c echo.Context) error {
		start := time.Now()
		err := next(c)
		if err != nil {
			c.Error(err)
		}
		if c.Path() != "/healthz" {
			slog.Info("request", "method", c.Request().Method, "route", c.Path(), "status", c.Response().Status,
				"ms", time.Since(start).Milliseconds())
		}
		return nil
	}
}

// withStore opens the caller's database for the duration of the request.
func (s *server) withStore(h func(echo.Context, *store.Store) error) echo.HandlerFunc {
	return func(c echo.Context) error {
		st, release, err := s.stores.Acquire(c.Request().Context(), userID(c))
		if err != nil {
			return err
		}
		defer release()
		return h(c, st)
	}
}

// today returns the caller's current date: the client's "today" query
// parameter when valid, otherwise the server's date in its configured zone.
func (s *server) today(c echo.Context) string {
	if t := c.QueryParam("today"); store.ValidDate(t) {
		return t
	}
	return s.cfg.Now().In(s.cfg.Location).Format("2006-01-02")
}

type meResponse struct {
	UserID string `json:"user_id"`
	identity.Profile
}

func (s *server) me(c echo.Context) error {
	id := userID(c)
	resp := meResponse{UserID: id}
	resp.Email = c.Request().Header.Get(identity.EmailHeader)
	if s.cfg.Profiles != nil {
		token := c.Request().Header.Get(identity.AccessTokenHeader)
		if p, err := s.cfg.Profiles.Fetch(c.Request().Context(), id, token); err != nil {
			slog.Debug("userinfo lookup failed; showing fallback profile", "err", err)
		} else {
			if p.Email == "" {
				p.Email = resp.Email
			}
			resp.Profile = p
		}
	}
	if resp.Picture == "" {
		resp.Picture = identity.PictureURL(s.cfg.PictureTemplate, id)
	}
	return c.JSON(http.StatusOK, resp)
}
