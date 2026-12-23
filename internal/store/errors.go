package store

import (
	"errors"
	"fmt"
	"strings"
)

// ErrNotFound means the requested record doesn't exist (or is in the
// wrong state for the operation, e.g. restoring an entry that isn't trashed).
var ErrNotFound = errors.New("store: not found")

// FieldError describes one invalid input field.
type FieldError struct {
	Field   string `json:"field"`
	Message string `json:"message"`
}

// ValidationError is returned when input fails validation. It carries
// every problem found, not just the first, so a client can show them all.
type ValidationError struct {
	Fields []FieldError
}

func (e *ValidationError) Error() string {
	parts := make([]string, len(e.Fields))
	for i, f := range e.Fields {
		parts[i] = f.Field + ": " + f.Message
	}
	return "invalid input: " + strings.Join(parts, "; ")
}

func (e *ValidationError) add(field, format string, args ...any) {
	e.Fields = append(e.Fields, FieldError{Field: field, Message: fmt.Sprintf(format, args...)})
}

func (e *ValidationError) orNil() error {
	if len(e.Fields) == 0 {
		return nil
	}
	return e
}

// ConflictError is returned when an update's expected version doesn't
// match the stored one (optimistic concurrency). CurrentVersion lets the
// caller tell the client what it's racing against.
type ConflictError struct {
	CurrentVersion int
}

func (e *ConflictError) Error() string {
	return fmt.Sprintf("store: version conflict (current version is %d)", e.CurrentVersion)
}
