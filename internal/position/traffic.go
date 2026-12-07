package position

import "time"

// Traffic is another aircraft, as an EFB's traffic display needs it.
type Traffic struct {
	// Callsign is shown next to the target; no commas.
	Callsign  string
	Lat       float64 // degrees, north positive
	Lon       float64 // degrees, east positive
	AltM      float64 // metres MSL
	VSFpm     float64 // vertical speed, feet per minute, climb positive
	TrackTrue float64 // degrees true, [0, 360)
	GSKnots   float64 // ground speed
	// ICAO is the 24-bit transponder address, unique per target.
	ICAO uint32
	// Category is the kind of aircraft, as GDL90's emitter category
	// numbers it, e.g. 1 light, 7 rotorcraft, 9 glider: 0 for no
	// information.
	Category uint8
	Airborne bool
}

// Ahead returns t moved for d along its track at its ground speed, as
// Sample.Ahead: where it is d after the sim told where it was. Its
// altitude stays.
func (t *Traffic) Ahead(d time.Duration) Traffic {
	out := *t
	out.Lat, out.Lon = ahead(t.Lat, t.Lon, t.GSKnots, t.TrackTrue, d)

	return out
}
