package userwaypoints

import (
	"io"

	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// MatchM is matchM, for the tests.
const MatchM = matchM

// Parse is parse, for its tests.
func Parse(r io.Reader) ([]Waypoint, error) { return parse(r) }

// NameOf is nameOf, for its tests.
func NameOf(w *Waypoint) route.Name { return nameOf(w) }
