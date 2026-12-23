package api

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"

	"github.com/labstack/echo/v4"

	"github.com/nathanamorin/local-journal/internal/store"
)

// Problem is an RFC 9457 problem details body (application/problem+json),
// extended with a stable machine-readable code and, for validation
// failures, per-field errors.
type Problem struct {
	Type           string             `json:"type"`
	Title          string             `json:"title"`
	Status         int                `json:"status"`
	Detail         string             `json:"detail,omitempty"`
	Code           string             `json:"code"`
	Errors         []store.FieldError `json:"errors,omitempty"`
	CurrentVersion int                `json:"current_version,omitempty"`
}

func (p *Problem) Error() string { return p.Title + ": " + p.Detail }

func problem(status int, code, detail string) *Problem {
	return &Problem{Type: "about:blank", Title: http.StatusText(status), Status: status, Code: code, Detail: detail}
}

func badRequest(detail string) *Problem { return problem(http.StatusBadRequest, "bad_request", detail) }

func invalid(field, msg string) *Problem {
	p := problem(http.StatusUnprocessableEntity, "validation_failed", "The request contains invalid fields.")
	p.Errors = []store.FieldError{{Field: field, Message: msg}}
	return p
}

// toProblem maps any handler error onto a Problem.
func toProblem(err error) *Problem {
	var p *Problem
	var ve *store.ValidationError
	var ce *store.ConflictError
	var he *echo.HTTPError
	switch {
	case errors.As(err, &p):
		return p
	case errors.As(err, &ve):
		p := problem(http.StatusUnprocessableEntity, "validation_failed", "The request contains invalid fields.")
		p.Errors = ve.Fields
		return p
	case errors.As(err, &ce):
		p := problem(http.StatusPreconditionFailed, "version_conflict",
			"This item was changed somewhere else since you loaded it. Reload it to get the latest version.")
		p.CurrentVersion = ce.CurrentVersion
		return p
	case errors.Is(err, store.ErrNotFound):
		return problem(http.StatusNotFound, "not_found", "No such item.")
	case errors.As(err, &he):
		code := map[int]string{
			http.StatusNotFound:              "not_found",
			http.StatusMethodNotAllowed:      "method_not_allowed",
			http.StatusRequestEntityTooLarge: "too_large",
			http.StatusUnauthorized:          "unauthenticated",
			http.StatusUnsupportedMediaType:  "unsupported_media_type",
		}[he.Code]
		if code == "" {
			code = "error"
		}
		msg, _ := he.Message.(string)
		return problem(he.Code, code, msg)
	default:
		return problem(http.StatusInternalServerError, "internal", "Something went wrong on our side.")
	}
}

// errorHandler renders every API error as problem+json.
func errorHandler(err error, c echo.Context) {
	if c.Response().Committed {
		return
	}
	p := toProblem(err)
	if p.Status >= 500 {
		slog.Error("request failed", "method", c.Request().Method, "path", c.Path(), "err", err)
	}
	if c.Request().Method == http.MethodHead {
		_ = c.NoContent(p.Status)
		return
	}
	body, _ := json.Marshal(p)
	_ = c.Blob(p.Status, "application/problem+json", body)
}
