// Package simfixes holds the waypoints, VORs and NDBs of the sim's
// navigation data, as SimConnect lists them for the whole world, and
// names a route's points by them: a point that is one of them, e.g. the
// IFR waypoint UMVEG, gets its ident. The whole world's are some hundred
// thousand, so each is kept compact, see Fix, and looked up by position,
// see Index.
package simfixes

import (
	"math"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// Kind is what a fix is.
type Kind uint8

const (
	// Waypoint is an intersection: an IFR waypoint, e.g. UMVEG, or any
	// other the sim's data has, e.g. a VFR one.
	Waypoint Kind = iota
	// VOR is a VOR, with or without a DME, not a localizer.
	VOR
	// NDB is an NDB.
	NDB
	// Kinds is how many kinds there are.
	Kinds
)

// String is the kind as the log names it, e.g. "waypoint".
func (k Kind) String() string {
	switch k {
	case Waypoint:
		return "waypoint"
	case VOR:
		return "VOR"
	case NDB:
		return "NDB"
	case Kinds:
	}

	return "fix"
}

const (
	// MaxIdent is the longest ident kept: ARINC 424's are 5 characters at
	// most, as are the avionics' user waypoints, which a point named by
	// it gets.
	MaxIdent = 5
	// regionLen is an ICAO region's length, e.g. LO.
	regionLen = 2
	// unitsPerDegree: positions are kept in tenths of a microdegree, a
	// centimetre, which int32 holds to 214°.
	unitsPerDegree = 1e7
)

// Fix is a waypoint, VOR or NDB of the sim's, in 16 bytes: its position,
// its ident, NUL-padded, its ICAO region and its kind.
type Fix struct {
	lat, lon int32
	ident    [MaxIdent]byte
	region   [regionLen]byte
	kind     Kind
}

// New is the fix of kind, ident, region and position, and whether it can
// be one: an ident of 1 to MaxIdent capital letters and digits, a region
// of at most 2 of them, a position on the globe, but not 0°/0°, which is
// none, as for the sim's airports.
func New(kind Kind, id, region string, lat, lon float64) (Fix, bool) {
	if kind >= Kinds || !ident.ValidUpTo(id, MaxIdent) ||
		region != "" && !ident.ValidUpTo(region, regionLen) ||
		!position.ValidLatLon(lat, lon) || position.NullIsland(lat, lon) {
		return Fix{}, false
	}

	f := Fix{lat: units(lat), lon: units(lon), kind: kind}
	copy(f.ident[:], id)
	copy(f.region[:], region)

	return f, true
}

// units is v in tenths of a microdegree.
func units(v float64) int32 { return int32(math.Round(v * unitsPerDegree)) }

// Kind is f's kind.
func (f *Fix) Kind() Kind { return f.kind }

// Ident is f's ident, e.g. UMVEG.
func (f *Fix) Ident() string { return strings.TrimRight(string(f.ident[:]), "\x00") }

// Region is f's ICAO region, e.g. LO, "" without.
func (f *Fix) Region() string { return strings.TrimRight(string(f.region[:]), "\x00") }

// Lat is f's latitude in degrees, north positive.
func (f *Fix) Lat() float64 { return float64(f.lat) / unitsPerDegree }

// Lon is f's longitude in degrees, east positive.
func (f *Fix) Lon() float64 { return float64(f.lon) / unitsPerDegree }
