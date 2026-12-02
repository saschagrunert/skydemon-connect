package userwaypoints

import "io"

// Parse is parse, for its tests.
func Parse(r io.Reader) ([]Waypoint, error) { return parse(r) }
