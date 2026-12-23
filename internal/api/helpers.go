package api

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strconv"
	"strings"

	"github.com/labstack/echo/v4"
)

// list is the envelope for collection responses.
type list[T any] struct {
	Items      []T     `json:"items"`
	NextCursor *string `json:"next_cursor"`
}

func etag(version int) string { return `"` + strconv.Itoa(version) + `"` }

// ifMatch returns the version in the If-Match header, or 0 when the header
// is absent or "*" (no precondition).
func ifMatch(c echo.Context) (int, error) {
	h := strings.TrimSpace(c.Request().Header.Get("If-Match"))
	if h == "" || h == "*" {
		return 0, nil
	}
	h = strings.TrimPrefix(h, "W/")
	v, err := strconv.Atoi(strings.Trim(h, `"`))
	if err != nil || v <= 0 {
		return 0, badRequest(`If-Match must be an ETag from a previous response, e.g. "3".`)
	}
	return v, nil
}

// writeVersioned writes a resource with its ETag, answering 304 to a
// matching If-None-Match on GET.
func writeVersioned(c echo.Context, status, version int, body any) error {
	tag := etag(version)
	c.Response().Header().Set("ETag", tag)
	if c.Request().Method == http.MethodGet && c.Request().Header.Get("If-None-Match") == tag {
		return c.NoContent(http.StatusNotModified)
	}
	return c.JSON(status, body)
}

// decodeJSON strictly decodes the request body into v.
func decodeJSON(c echo.Context, v any) error {
	body, err := io.ReadAll(c.Request().Body)
	if err != nil {
		var he *echo.HTTPError
		var mbe *http.MaxBytesError
		if errors.As(err, &he) {
			return he
		}
		if errors.As(err, &mbe) {
			return echo.ErrStatusRequestEntityTooLarge
		}
		return badRequest("could not read the request body")
	}
	if len(bytes.TrimSpace(body)) == 0 {
		return badRequest("the request body must be a JSON object")
	}
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		return jsonProblem(err)
	}
	return nil
}

func jsonProblem(err error) error {
	var te *json.UnmarshalTypeError
	if errors.As(err, &te) {
		return invalid(te.Field, "has the wrong type (expected "+te.Type.String()+")")
	}
	if f, ok := strings.CutPrefix(err.Error(), "json: unknown field "); ok {
		return invalid(strings.Trim(f, `"`), "is not a known field")
	}
	return badRequest("malformed JSON: " + err.Error())
}

// patchFields decodes a PATCH body into its top-level fields, rejecting
// any field not in allowed.
func patchFields(c echo.Context, allowed ...string) (map[string]json.RawMessage, error) {
	var m map[string]json.RawMessage
	if err := decodeJSON(c, &m); err != nil {
		return nil, err
	}
	ok := map[string]bool{}
	for _, a := range allowed {
		ok[a] = true
	}
	var unknown []string
	for k := range m {
		if !ok[k] {
			unknown = append(unknown, k)
		}
	}
	if len(unknown) > 0 {
		sort.Strings(unknown)
		return nil, invalid(unknown[0], "is not a field that can be changed")
	}
	return m, nil
}

// field decodes m[name] into dst if present, reporting whether it was.
// null is rejected for non-nullable fields.
func field[T any](m map[string]json.RawMessage, name string, dst **T) error {
	raw, ok := m[name]
	if !ok {
		return nil
	}
	if string(raw) == "null" {
		return invalid(name, "cannot be null")
	}
	var v T
	if err := json.Unmarshal(raw, &v); err != nil {
		return invalid(name, fmt.Sprintf("has the wrong type (%s)", err.Error()))
	}
	*dst = &v
	return nil
}

func queryBool(c echo.Context, name string) (bool, error) {
	v := c.QueryParam(name)
	if v == "" {
		return false, nil
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		return false, invalid(name, "must be true or false")
	}
	return b, nil
}
