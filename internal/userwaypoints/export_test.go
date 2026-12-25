package userwaypoints

import "github.com/saschagrunert/skydemon-connect/internal/route"

// MatchM is matchM, for the tests.
const MatchM = matchM

// NameOf is nameOf, for its tests.
func NameOf(w *Waypoint) route.Name { return nameOf(w) }
