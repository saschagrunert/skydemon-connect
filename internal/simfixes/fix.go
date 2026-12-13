// Package simfixes holds the waypoints, VORs and NDBs of the sim's
// navigation data, as SimConnect lists them for the whole world, and
// names a route's points by them: a point that is one of them, e.g. the
// IFR waypoint UMVEG, gets its ident. The whole world's are some hundred
// thousand, so each is kept compact, see Fix, and looked up by position,
// see Index.
package simfixes

import (
	"fmt"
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
	// hzPerTensKHz and tensKHzPerMHz convert a VOR's frequency, kept in
	// tens of kHz.
	hzPerTensKHz  = 10000
	tensKHzPerMHz = 100
	// minVORTensKHz and maxVORTensKHz bound a VOR's band, 108 to 118 MHz:
	// a frequency outside it is not told, e.g. one of a list in a unit
	// other than Hz.
	minVORTensKHz = 10800
	maxVORTensKHz = 11800
)

// Signal is what a VOR of the sim's sends, as SimConnect's list says:
// the VOR's own, which the NAV radios tune, a DME's, both or neither.
type Signal uint8

const (
	// SignalNAV is a VOR's signal, which the NAV radios tune.
	SignalNAV Signal = 1 << iota
	// SignalDME is a DME's.
	SignalDME
	// signalKnown marks a Signal the list gave, also one of neither.
	signalKnown
)

// Fix is a waypoint, VOR or NDB of the sim's, in 20 bytes: its position,
// its ident, NUL-padded, its ICAO region and its kind, and of a VOR what
// it sends and its frequency, see SetSignal.
type Fix struct {
	lat, lon int32
	ident    [MaxIdent]byte
	region   [regionLen]byte
	kind     Kind
	// signal is a VOR's, as the sim's list says: none known of a VOR of
	// a file, which keeps neither, nor of the other kinds.
	signal Signal
	// tensKHz is a VOR's frequency in tens of kHz, e.g. 11470 for 114.70
	// MHz, 0 where unknown.
	tensKHz uint16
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

// SetSignal sets what f, a VOR, sends, signal, on freqHz, its frequency
// in Hz, as the sim's list says; one of more than 655.35 MHz, rounded to
// tens of kHz, is none. Of another kind, f stays as it is.
func (f *Fix) SetSignal(signal Signal, freqHz uint32) {
	if f.kind != VOR {
		return
	}

	f.signal = signal | signalKnown

	f.tensKHz = 0
	if tens := (uint64(freqHz) + hzPerTensKHz/2) / hzPerTensKHz; tens <= math.MaxUint16 {
		f.tensKHz = uint16(tens)
	}
}

// units is v in tenths of a microdegree.
func units(v float64) int32 { return int32(math.Round(v * unitsPerDegree)) }

// Kind is f's kind.
func (f *Fix) Kind() Kind { return f.kind }

// Station is what f is, as the log names it: of a VOR whose signal is
// known, "DME" for a DME without a VOR's signal, else its kind's name,
// e.g. "VOR".
func (f *Fix) Station() string {
	if f.signal&signalKnown != 0 && f.signal&SignalNAV == 0 && f.signal&SignalDME != 0 {
		return "DME"
	}

	return f.kind.String()
}

// Radio is what the log says of f's signal and frequency, e.g. "114.70
// MHz", or "no signal, 114.70 MHz" of a VOR that sends neither a VOR's
// nor a DME's; "" where unknown. A frequency outside the VORs' band, 108
// to 118 MHz, isn't told.
func (f *Fix) Radio() string {
	var parts []string

	if f.signal&signalKnown != 0 && f.signal&(SignalNAV|SignalDME) == 0 {
		parts = append(parts, "no signal")
	}

	if f.tensKHz >= minVORTensKHz && f.tensKHz < maxVORTensKHz {
		parts = append(parts, fmt.Sprintf("%d.%02d MHz", f.tensKHz/tensKHzPerMHz,
			f.tensKHz%tensKHzPerMHz))
	}

	return strings.Join(parts, ", ")
}

// Ident is f's ident, e.g. UMVEG.
func (f *Fix) Ident() string { return strings.TrimRight(string(f.ident[:]), "\x00") }

// Region is f's ICAO region, e.g. LO, "" without.
func (f *Fix) Region() string { return strings.TrimRight(string(f.region[:]), "\x00") }

// Lat is f's latitude in degrees, north positive.
func (f *Fix) Lat() float64 { return float64(f.lat) / unitsPerDegree }

// Lon is f's longitude in degrees, east positive.
func (f *Fix) Lon() float64 { return float64(f.lon) / unitsPerDegree }
