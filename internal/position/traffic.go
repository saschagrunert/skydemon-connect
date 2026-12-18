package position

import "time"

// Category is the kind of an aircraft, numbered as GDL90's emitter
// categories number them, so that gdl90 sends it as it is.
type Category uint8

// The kinds of aircraft the sim's traffic tells apart.
const (
	CategoryNone       Category = 0
	CategoryLight      Category = 1 // under 15 500 lb
	CategorySmall      Category = 2 // 15 500 to 75 000 lb
	CategoryLarge      Category = 3 // 75 000 to 300 000 lb
	CategoryHeavy      Category = 5 // over 300 000 lb
	CategoryRotorcraft Category = 7
	CategoryGlider     Category = 9
)

// Traffic is another aircraft, as an EFB's traffic display needs it.
type Traffic struct {
	// Received is when the sim told this target, zero to use the time
	// the feed gets it. Aircraft and helicopters arrive separately.
	Received time.Time
	// Callsign is shown next to the target; no commas.
	Callsign  string
	Lat       float64 // degrees, north positive
	Lon       float64 // degrees, east positive
	AltM      float64 // metres MSL
	VSFpm     float64 // vertical speed, feet per minute, climb positive
	TrackTrue float64 // degrees true, [0, 360)
	GSKnots   float64 // ground speed
	// TrackIsHeading says that TrackTrue is the target's true heading:
	// the sim told it slower than MinTrackKnots, too slow for a track.
	// It stays as the sender zeroes GSKnots, see feed's movedOn.
	TrackIsHeading bool
	// ICAO is the 24-bit transponder address, unique per target.
	ICAO uint32
	// Category is the kind of aircraft, CategoryNone for no information.
	Category Category
	Airborne bool
	// Extrapolated says that the target was moved on from where the sim
	// told it was longer ago than a receiver counts as up to date, or
	// that the sim keeps telling the same position of a target it says
	// is moving, see feed's movedOn.
	Extrapolated bool
	// PressureOffsetFt is how far the target's pressure altitude is
	// above AltM, as Sample's: see PressureAltitudeFt.
	PressureOffsetFt float32
}

// PressureAltitudeFt is t's pressure altitude in feet next to own's, see
// Sample.PressureAltitudeFt, so that an EFB, which takes the difference,
// compares like with like: the one the sim told, or, where it told none,
// t's altitude MSL with own's offset, as the air pressure changes little
// within the traffic's range; t's altitude MSL where own has none, as
// own's is MSL then too.
func (t *Traffic) PressureAltitudeFt(own *Sample) float64 {
	offset := t.PressureOffsetFt

	switch {
	case own.PressureOffsetFt == 0:
		offset = 0
	case offset == 0:
		offset = own.PressureOffsetFt
	}

	return t.AltM/FeetToMeters + float64(offset)
}

// Ahead returns t moved for d along its track at its ground speed, as
// Sample.Ahead: where it is d after the sim told where it was. Its
// altitude stays, and so does Extrapolated, which the sender sets, see
// its doc.
func (t *Traffic) Ahead(d time.Duration) Traffic {
	out := *t
	out.Lat, out.Lon = ahead(t.Lat, t.Lon, t.GSKnots, t.TrackTrue, d)

	return out
}
