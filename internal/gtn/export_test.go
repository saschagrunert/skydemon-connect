package gtn

import (
	"log"

	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// ErrNotTrusted is errNotTrusted, for the tests.
var ErrNotTrusted = errNotTrusted

// New returns a Writer into dir, unchecked.
func New(dir string, l *log.Logger) *Writer { return NewChecked(dir, nil, l) }

// SetRoute hands over the newest route, with all its names.
func (w *Writer) SetRoute(r *route.Route) { w.SetNamedRoute(r, true) }

// Warning is the text of NextWarning.
func (w *Writer) Warning() string {
	text, _ := w.NextWarning()

	return text
}
