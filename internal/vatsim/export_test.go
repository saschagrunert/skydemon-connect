package vatsim

// MaxURL is maxURL, for the tests to check.
const MaxURL = maxURL

// FPL is the plan as an ICAO flight plan message, an item a line, for the
// tests to check.
func (p *Plan) FPL() string { return p.message(p.Route) }
