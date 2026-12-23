package api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"gopkg.in/yaml.v3"

	"github.com/nathanamorin/local-journal/internal/store"
)

type testServer struct {
	t   *testing.T
	srv *httptest.Server
}

func newServer(t *testing.T, cfg Config) *testServer {
	t.Helper()
	m, err := store.NewManager(t.TempDir(), time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(m.CloseAll)
	if cfg.Now == nil {
		cfg.Now = func() time.Time { return time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC) }
		cfg.Location = time.UTC
	}
	static := fstest.MapFS{
		"index.html":           {Data: []byte("<!doctype html><title>Journal</title>")},
		"assets/app-abc.js":    {Data: []byte("console.log(1)")},
		"manifest.webmanifest": {Data: []byte("{}")},
	}
	srv := httptest.NewServer(New(cfg, m, static))
	t.Cleanup(srv.Close)
	return &testServer{t: t, srv: srv}
}

type resp struct {
	status int
	header http.Header
	body   []byte
}

func (r resp) json(t *testing.T, v any) {
	t.Helper()
	if err := json.Unmarshal(r.body, v); err != nil {
		t.Fatalf("decoding %q: %v", r.body, err)
	}
}

func (r resp) problem(t *testing.T) Problem {
	t.Helper()
	if ct := r.header.Get("Content-Type"); ct != "application/problem+json" {
		t.Fatalf("content-type = %q, body %s", ct, r.body)
	}
	var p Problem
	r.json(t, &p)
	return p
}

// do sends a request as user "alice" unless headers override it.
func (s *testServer) do(method, path, body string, headers ...string) resp {
	s.t.Helper()
	var rd io.Reader
	if body != "" {
		rd = strings.NewReader(body)
	}
	req, _ := http.NewRequest(method, s.srv.URL+path, rd)
	req.Header.Set("X-Auth-Request-User", "alice")
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	for i := 0; i+1 < len(headers); i += 2 {
		if headers[i+1] == "" {
			req.Header.Del(headers[i])
		} else {
			req.Header.Set(headers[i], headers[i+1])
		}
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		s.t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return resp{res.StatusCode, res.Header, b}
}

func TestAuthFailsClosed(t *testing.T) {
	s := newServer(t, Config{})
	r := s.do("GET", "/api/v1/entries", "", "X-Auth-Request-User", "")
	if r.status != 401 || r.problem(t).Code != "unauthenticated" {
		t.Fatalf("got %d %s", r.status, r.body)
	}
	if r := s.do("GET", "/healthz", "", "X-Auth-Request-User", ""); r.status != 200 {
		t.Fatalf("healthz = %d", r.status)
	}
	dev := newServer(t, Config{DevUser: "dev"})
	if r := dev.do("GET", "/api/v1/me", "", "X-Auth-Request-User", ""); r.status != 200 || !strings.Contains(string(r.body), `"user_id":"dev"`) {
		t.Fatalf("dev user: %d %s", r.status, r.body)
	}
}

func TestMe(t *testing.T) {
	s := newServer(t, Config{PictureTemplate: "https://id.example/api/users/{sub}/profile-picture.png"})
	r := s.do("GET", "/api/v1/me", "", "X-Auth-Request-Email", "alice@example.com")
	var me map[string]string
	r.json(t, &me)
	if me["user_id"] != "alice" || me["email"] != "alice@example.com" || me["picture"] != "https://id.example/api/users/alice/profile-picture.png" {
		t.Fatalf("me = %v", me)
	}
}

func TestEntryLifecycle(t *testing.T) {
	s := newServer(t, Config{})
	r := s.do("POST", "/api/v1/entries", `{"title":"Hello","body":"First entry","tags":["Life"],"mood":4}`)
	if r.status != 201 {
		t.Fatalf("create = %d %s", r.status, r.body)
	}
	var e store.Entry
	r.json(t, &e)
	if r.header.Get("Location") != "/api/v1/entries/"+e.ID || r.header.Get("ETag") != `"1"` {
		t.Fatalf("headers = %v", r.header)
	}
	if e.EntryDate != "2026-12-23" {
		t.Errorf("default date = %s", e.EntryDate)
	}
	if r.header.Get("Cache-Control") != "private, no-cache" {
		t.Errorf("api cache-control = %q", r.header.Get("Cache-Control"))
	}

	if r := s.do("GET", "/api/v1/entries/"+e.ID, "", "If-None-Match", `"1"`); r.status != 304 {
		t.Errorf("conditional get = %d", r.status)
	}

	// Partial update with a precondition.
	r = s.do("PATCH", "/api/v1/entries/"+e.ID, `{"body":"Edited","mood":null}`, "If-Match", `"1"`)
	if r.status != 200 || r.header.Get("ETag") != `"2"` {
		t.Fatalf("patch = %d %s", r.status, r.body)
	}
	var up store.Entry
	r.json(t, &up)
	if up.Body != "Edited" || up.Mood != nil || up.Title != "Hello" || up.Tags[0] != "life" {
		t.Fatalf("patched = %+v", up)
	}

	// A stale precondition is a 412 with the current version.
	r = s.do("PATCH", "/api/v1/entries/"+e.ID, `{"body":"lost update"}`, "If-Match", `"1"`)
	if p := r.problem(t); r.status != 412 || p.Code != "version_conflict" || p.CurrentVersion != 2 {
		t.Fatalf("conflict = %d %+v", r.status, p)
	}

	// Strictness.
	r = s.do("PATCH", "/api/v1/entries/"+e.ID, `{"version":3}`)
	if p := r.problem(t); r.status != 422 || p.Errors[0].Field != "version" {
		t.Fatalf("unknown field = %d %s", r.status, r.body)
	}
	r = s.do("PATCH", "/api/v1/entries/"+e.ID, `{"mood":9}`)
	if p := r.problem(t); r.status != 422 || p.Errors[0].Field != "mood" {
		t.Fatalf("bad mood = %d %s", r.status, r.body)
	}
	r = s.do("PATCH", "/api/v1/entries/"+e.ID, `{"title":null}`)
	if r.status != 422 {
		t.Fatalf("null title = %d", r.status)
	}
	r = s.do("POST", "/api/v1/entries", `{"title":5}`)
	if p := r.problem(t); r.status != 422 || p.Errors[0].Field != "title" {
		t.Fatalf("wrong type = %d %s", r.status, r.body)
	}
	if r := s.do("PATCH", "/api/v1/entries/"+e.ID, `{"body":"x"}`, "If-Match", "garbage"); r.status != 400 {
		t.Fatalf("bad if-match = %d", r.status)
	}

	// Trash, restore, permanent delete.
	if r := s.do("DELETE", "/api/v1/entries/"+e.ID+"?permanent=true", ""); r.status != 409 || r.problem(t).Code != "not_in_trash" {
		t.Fatalf("permanent delete of live entry = %d %s", r.status, r.body)
	}
	r = s.do("DELETE", "/api/v1/entries/"+e.ID, "")
	var trashed store.Entry
	r.json(t, &trashed)
	if r.status != 200 || trashed.DeletedAt == nil {
		t.Fatalf("trash = %d %s", r.status, r.body)
	}
	var page list[store.EntrySummary]
	s.do("GET", "/api/v1/entries?trashed=true", "").json(t, &page)
	if len(page.Items) != 1 {
		t.Fatal("not in trash listing")
	}
	if r := s.do("POST", "/api/v1/entries/"+e.ID+"/restore", ""); r.status != 200 {
		t.Fatalf("restore = %d", r.status)
	}
	s.do("DELETE", "/api/v1/entries/"+e.ID, "")
	if r := s.do("DELETE", "/api/v1/entries/"+e.ID+"?permanent=true", ""); r.status != 204 {
		t.Fatalf("permanent delete = %d %s", r.status, r.body)
	}
	if r := s.do("GET", "/api/v1/entries/"+e.ID, ""); r.status != 404 || r.problem(t).Code != "not_found" {
		t.Fatalf("after delete = %d", r.status)
	}
}

func TestClientIDsAreIdempotent(t *testing.T) {
	s := newServer(t, Config{})
	body := `{"id":"0193f3c2-7a1e-7c3b-9d2e-1f2a3b4c5d6e","body":"offline draft"}`
	if r := s.do("POST", "/api/v1/entries", body); r.status != 201 {
		t.Fatalf("create = %d %s", r.status, r.body)
	}
	if r := s.do("POST", "/api/v1/entries", body); r.status != 409 || r.problem(t).Code != "already_exists" {
		t.Fatalf("replay = %d %s", r.status, r.body)
	}
}

func TestListingPaginationAndSearch(t *testing.T) {
	s := newServer(t, Config{})
	for _, d := range []string{"2026-12-01", "2026-12-02", "2026-12-03"} {
		s.do("POST", "/api/v1/entries", `{"entry_date":"`+d+`","body":"walked the dog"}`)
	}
	var page list[store.EntrySummary]
	s.do("GET", "/api/v1/entries?limit=2", "").json(t, &page)
	if len(page.Items) != 2 || page.NextCursor == nil || page.Items[0].EntryDate != "2026-12-03" {
		t.Fatalf("page 1 = %+v", page)
	}
	var page2 list[store.EntrySummary]
	s.do("GET", "/api/v1/entries?limit=2&cursor="+*page.NextCursor, "").json(t, &page2)
	if len(page2.Items) != 1 || page2.NextCursor != nil {
		t.Fatalf("page 2 = %+v", page2)
	}
	var found list[store.EntrySummary]
	s.do("GET", "/api/v1/entries?q=dog", "").json(t, &found)
	if len(found.Items) != 3 || !strings.Contains(found.Items[0].Snippet, "\u0002dog\u0003") {
		t.Fatalf("search = %+v", found)
	}
	for _, bad := range []string{"limit=0", "limit=abc", "starred=maybe", "from=yesterday", "cursor=***"} {
		if r := s.do("GET", "/api/v1/entries?"+bad, ""); r.status != 422 {
			t.Errorf("%s: status %d", bad, r.status)
		}
	}
}

func TestUsersAreIsolated(t *testing.T) {
	s := newServer(t, Config{})
	r := s.do("POST", "/api/v1/entries", `{"body":"private"}`)
	var e store.Entry
	r.json(t, &e)
	if r := s.do("GET", "/api/v1/entries/"+e.ID, "", "X-Auth-Request-User", "mallory"); r.status != 404 {
		t.Fatalf("other user read = %d", r.status)
	}
	var page list[store.EntrySummary]
	s.do("GET", "/api/v1/entries", "", "X-Auth-Request-User", "mallory").json(t, &page)
	if len(page.Items) != 0 {
		t.Fatal("other user sees entries")
	}
}

func TestCalendarStatsTags(t *testing.T) {
	s := newServer(t, Config{})
	s.do("POST", "/api/v1/entries", `{"entry_date":"2026-12-22","body":"a b c","tags":["x"],"mood":3}`)
	s.do("POST", "/api/v1/entries", `{"entry_date":"2026-12-23","body":"d e","tags":["x","y"]}`)

	var cal struct {
		From, To string
		Days     []store.CalendarDay
	}
	s.do("GET", "/api/v1/calendar", "").json(t, &cal)
	if cal.From != "2026-12-01" || cal.To != "2026-12-31" || len(cal.Days) != 2 {
		t.Fatalf("calendar = %+v", cal)
	}
	if r := s.do("GET", "/api/v1/calendar?from=2026-12-31&to=2026-12-01", ""); r.status != 422 {
		t.Fatalf("reversed range = %d", r.status)
	}
	var st store.Stats
	s.do("GET", "/api/v1/stats?today=2026-12-23", "").json(t, &st)
	if st.TotalEntries != 2 || st.CurrentStreak != 2 || st.TotalWords != 5 {
		t.Fatalf("stats = %+v", st)
	}
	var tags list[store.TagCount]
	s.do("GET", "/api/v1/tags", "").json(t, &tags)
	if len(tags.Items) != 2 || tags.Items[0].Tag != "x" || tags.Items[0].Count != 2 {
		t.Fatalf("tags = %+v", tags)
	}
}

func TestNotesAPI(t *testing.T) {
	s := newServer(t, Config{})
	r := s.do("POST", "/api/v1/notes", `{"title":"Focus","body":"- [ ] ship it","color":"yellow"}`)
	if r.status != 201 {
		t.Fatalf("create = %d %s", r.status, r.body)
	}
	var n store.Note
	r.json(t, &n)
	r = s.do("PATCH", "/api/v1/notes/"+n.ID, `{"body":"- [x] ship it","pinned":true}`, "If-Match", etag(n.Version))
	if r.status != 200 {
		t.Fatalf("patch = %d %s", r.status, r.body)
	}
	if r := s.do("PATCH", "/api/v1/notes/"+n.ID, `{"color":"neon"}`); r.status != 422 {
		t.Fatalf("bad color = %d", r.status)
	}
	if r := s.do("DELETE", "/api/v1/notes/"+n.ID, "", "If-Match", `"1"`); r.status != 412 {
		t.Fatalf("stale delete = %d", r.status)
	}
	var notes list[store.Note]
	s.do("GET", "/api/v1/notes", "").json(t, &notes)
	if len(notes.Items) != 1 || !notes.Items[0].Pinned {
		t.Fatalf("list = %+v", notes)
	}
	if r := s.do("DELETE", "/api/v1/notes/"+n.ID, ""); r.status != 204 {
		t.Fatalf("delete = %d", r.status)
	}
}

func TestExportImport(t *testing.T) {
	s := newServer(t, Config{})
	s.do("POST", "/api/v1/entries", `{"entry_date":"2026-12-22","title":"Day","body":"text"}`)
	s.do("POST", "/api/v1/notes", `{"body":"now"}`)
	r := s.do("GET", "/api/v1/export", "")
	if r.status != 200 || r.header.Get("Content-Disposition") != `attachment; filename="journal-2026-12-23.json"` {
		t.Fatalf("export = %d %v", r.status, r.header)
	}
	exported := string(r.body)
	md := s.do("GET", "/api/v1/export?format=markdown", "")
	if !strings.HasPrefix(md.header.Get("Content-Type"), "text/markdown") || !strings.Contains(string(md.body), "Day") {
		t.Fatalf("markdown export = %v %s", md.header, md.body)
	}
	if r := s.do("GET", "/api/v1/export?format=pdf", ""); r.status != 422 {
		t.Fatalf("bad format = %d", r.status)
	}

	r = s.do("POST", "/api/v1/import", exported, "X-Auth-Request-User", "bob")
	var res store.ImportResult
	r.json(t, &res)
	if r.status != 200 || res.EntriesImported != 1 || res.NotesImported != 1 {
		t.Fatalf("import = %d %s", r.status, r.body)
	}
	if r := s.do("POST", "/api/v1/import", `{"format":"evernote"}`); r.status != 422 {
		t.Fatalf("bad import = %d", r.status)
	}
}

func TestRequestHygiene(t *testing.T) {
	s := newServer(t, Config{})
	// Cross-site writes are refused.
	if r := s.do("POST", "/api/v1/entries", `{"body":"x"}`, "Sec-Fetch-Site", "cross-site"); r.status != 403 {
		t.Fatalf("cross-site = %d", r.status)
	}
	if r := s.do("POST", "/api/v1/entries", `{"body":"x"}`, "Sec-Fetch-Site", "same-origin"); r.status != 201 {
		t.Fatalf("same-origin = %d", r.status)
	}
	// Form posts are refused.
	if r := s.do("POST", "/api/v1/entries", `body=x`, "Content-Type", "application/x-www-form-urlencoded"); r.status != 415 {
		t.Fatalf("form = %d", r.status)
	}
	// Body limits.
	big := `{"body":"` + strings.Repeat("a", 3<<20) + `"}`
	if r := s.do("POST", "/api/v1/entries", big); r.status != 413 {
		t.Fatalf("oversized = %d", r.status)
	}
	// Malformed JSON.
	if r := s.do("POST", "/api/v1/entries", `{"body":`); r.status != 400 || r.problem(t).Code != "bad_request" {
		t.Fatalf("malformed = %d", r.status)
	}
	// Unknown API routes are JSON 404s, not the SPA.
	if r := s.do("GET", "/api/v1/nope", ""); r.status != 404 || r.problem(t).Code != "not_found" {
		t.Fatalf("unknown api = %d %s", r.status, r.body)
	}
	if r := s.do("PUT", "/api/v1/entries", `{}`); r.status != 405 && r.status != 404 {
		t.Fatalf("wrong method = %d", r.status)
	}
	r := s.do("GET", "/", "")
	if csp := r.header.Get("Content-Security-Policy"); !strings.Contains(csp, "frame-ancestors 'none'") {
		t.Fatalf("csp = %q", csp)
	}
}

func TestSPA(t *testing.T) {
	s := newServer(t, Config{})
	for _, p := range []string{"/", "/entries/123", "/notes", "/index.html"} {
		r := s.do("GET", p, "", "X-Auth-Request-User", "")
		if r.status != 200 || !strings.Contains(string(r.body), "<title>Journal</title>") || r.header.Get("Cache-Control") != "no-cache" {
			t.Errorf("%s: %d %q %s", p, r.status, r.header.Get("Cache-Control"), r.body)
		}
	}
	r := s.do("GET", "/assets/app-abc.js", "")
	if r.status != 200 || !strings.Contains(r.header.Get("Cache-Control"), "immutable") {
		t.Errorf("asset: %d %v", r.status, r.header)
	}
	if r := s.do("GET", "/manifest.webmanifest", ""); r.header.Get("Content-Type") != "application/manifest+json" {
		t.Errorf("manifest content-type = %q", r.header.Get("Content-Type"))
	}
	if r := s.do("GET", "/../../etc/passwd", ""); strings.Contains(string(r.body), "root:") {
		t.Error("path traversal")
	}
}

// TestOpenAPICoversRoutes keeps the published spec in sync with the router.
func TestOpenAPICoversRoutes(t *testing.T) {
	var spec struct {
		Paths map[string]map[string]any `yaml:"paths"`
	}
	if err := yaml.Unmarshal(openAPISpec, &spec); err != nil {
		t.Fatal(err)
	}
	m, _ := store.NewManager(t.TempDir(), time.Minute)
	e := New(Config{}, m, nil)
	param := regexp.MustCompile(`:(\w+)`)
	for _, r := range e.Routes() {
		if !strings.HasPrefix(r.Path, Prefix+"/") || strings.HasSuffix(r.Path, "*") || r.Path == Prefix+"/openapi.yaml" {
			continue
		}
		p := param.ReplaceAllString(strings.TrimPrefix(r.Path, Prefix), "{$1}")
		ops, ok := spec.Paths[p]
		if !ok {
			t.Errorf("route %s %s missing from openapi.yaml", r.Method, p)
			continue
		}
		if _, ok := ops[strings.ToLower(r.Method)]; !ok {
			t.Errorf("method %s %s missing from openapi.yaml", r.Method, p)
		}
	}
	s := newServer(t, Config{})
	if r := s.do("GET", "/api/v1/openapi.yaml", ""); r.status != 200 || !strings.HasPrefix(string(r.body), "openapi: 3.1.0") {
		t.Fatalf("spec endpoint = %d", r.status)
	}
}
