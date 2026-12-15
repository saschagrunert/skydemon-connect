package openaip

import (
	"encoding/json"
	"fmt"
	"math"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// Bounds of the FIS sectors kept: an item past them isn't one openAIP
// sends as of now, but openAIP imported polygons of up to 35000 corners
// in July 2026 (3P enrouteServer's openAIP2.py), and the sectors of one
// country are read for each FIS asked for.
const (
	// maxSectorCorners bounds the corners of a sector, of all its rings:
	// one of more is thinned out to it, see thin. 3P strata's recorded
	// answer has a German one of 1122.
	maxSectorCorners = 4000
	// maxRings bounds a sector's rings: its outer ring, its holes, and of
	// a MultiPolygon its polygons'; those after are left out.
	maxRings = 16
	// maxSectors bounds a country's sectors: more are an error, see
	// errTooManySectors. A country has a few dozen at most.
	maxSectors = 500
	// maxStation bounds a frequency's name, e.g. "LANGEN INFORMATION".
	maxStation = 40
	// cornerSize is about what a corner takes in a cache file.
	cornerSize = 24
)

// The GeoJSON types of a FIS sector's geometry.
const (
	geoPolygon      = "Polygon"
	geoMultiPolygon = "MultiPolygon"
)

// errTooManySectors: a country has more than maxSectors FIS sectors; held
// back as a country too large to keep.
var errTooManySectors = fmt.Errorf("%w: more than %d FIS sectors", errTooLarge, maxSectors)

// Datum is what a Limit is above, openAIP's referenceDatum.
type Datum int

// The datums, by openAIP's numbers (3P).
const (
	DatumGND Datum = 0
	DatumMSL Datum = 1
	DatumSTD Datum = 2
)

// Limit is a FIS sector's lower or upper limit: Ft feet above Datum, a
// flight level as its feet above STD, e.g. FL 130 as 13000.
type Limit struct {
	Ft    float64 `json:"ft"`
	Datum Datum   `json:"datum"`
}

// String is the limit as charts say it, e.g. "GND", "1000 ft AGL", "3500
// ft MSL" or "FL 130".
func (l Limit) String() string {
	const ftPerFL = 100

	feet := strconv.FormatFloat(math.Round(l.Ft), 'f', -1, 64)

	switch l.Datum {
	case DatumGND:
		if math.Round(l.Ft) == 0 {
			return "GND"
		}

		return feet + " ft AGL"
	case DatumMSL:
		return feet + " ft MSL"
	case DatumSTD:
	}

	return "FL " + strconv.FormatFloat(math.Round(l.Ft/ftPerFL), 'f', -1, 64)
}

// Sector is a FIS sector, as kept: the frequency of its FIS, MHz, a COM
// radio's, see comMHz, and the name of it, Station, e.g. "LANGEN
// INFORMATION", "" without; its lower and upper limit, and its polygon,
// as position.InPolygon takes it.
type Sector struct {
	MHz     float64         `json:"mhz"`
	Station string          `json:"station,omitempty"`
	Lower   Limit           `json:"lower"`
	Upper   Limit           `json:"upper"`
	Rings   []position.Ring `json:"rings"`
}

// size is about how many bytes s takes in a cache file.
func (s *Sector) size() int {
	n := len(s.Station)
	for _, r := range s.Rings {
		n += cornerSize * len(r)
	}

	return n
}

// sector is a, an airspace, as a FIS sector kept, and whether it is one
// to keep: of the type of one, fisSectorType, with a name, an ID of the
// size openAIP's have, both limits, a COM frequency, see frequency, and a
// polygon, see rings.
func (a *apiItem) sector() (Item, bool) {
	name := ident.Clean(a.Name)
	if a.Type != fisSectorType || name == "" || len(a.ID) > maxID ||
		a.LowerLimit == nil || a.UpperLimit == nil {
		return Item{}, false
	}

	lower, lowOK := a.LowerLimit.limit()
	upper, upOK := a.UpperLimit.limit()
	mhz, station, freqOK := a.frequency()
	rings, ringsOK := a.rings()

	if !lowOK || !upOK || !freqOK || !ringsOK {
		return Item{}, false
	}

	return Item{
		ID: a.ID, Name: name, Lat: rings[0][0][0], Lon: rings[0][0][1], Type: a.Type,
		Sector: &Sector{MHz: mhz, Station: station, Lower: lower, Upper: upper, Rings: rings},
	}, true
}

// limit is l as kept, and whether it is one of the units and datums
// openAIP's are (3P): a flight level above STD only.
func (l *apiLimit) limit() (Limit, bool) {
	const (
		unitM, unitFt, unitFL = 0, 1, 6
		ftPerFL               = 100
	)

	if !position.Finite(l.Value) {
		return Limit{}, false
	}

	datum := Datum(l.ReferenceDatum)
	if datum != DatumGND && datum != DatumMSL && datum != DatumSTD {
		return Limit{}, false
	}

	switch l.Unit {
	case unitM:
		return Limit{Ft: l.Value / position.FeetToMeters, Datum: datum}, datum != DatumSTD
	case unitFt:
		return Limit{Ft: l.Value, Datum: datum}, datum != DatumSTD
	case unitFL:
		return Limit{Ft: l.Value * ftPerFL, Datum: datum}, datum == DatumSTD
	}

	return Limit{}, false
}

// frequency is a's FIS frequency, in MHz, and its name, on one line: the
// first primary one a COM radio tunes, see comMHz, else the first it
// tunes; false for none.
func (a *apiItem) frequency() (float64, string, bool) {
	found, foundPrimary := -1, false

	mhz := make([]float64, len(a.Frequencies))
	for i := range a.Frequencies {
		f := &a.Frequencies[i]

		v, ok := f.mhz()
		if !ok {
			continue
		}

		mhz[i] = v

		if found < 0 || f.Primary && !foundPrimary {
			found, foundPrimary = i, f.Primary
		}
	}

	if found < 0 {
		return 0, "", false
	}

	return mhz[found], prose.OneLine(a.Frequencies[found].Name, maxStation), true
}

// mhz is f's value in MHz, of a COM radio, see comMHz; false for another.
func (f *apiFrequency) mhz() (float64, bool) {
	const (
		unitKHz, unitMHz = 1, 2
		kHzPerMHz        = 1000
	)

	var v float64

	var text string
	if json.Unmarshal(f.Value, &text) == nil {
		parsed, err := strconv.ParseFloat(strings.TrimSpace(text), 64)
		if err != nil {
			return 0, false
		}

		v = parsed
	} else if json.Unmarshal(f.Value, &v) != nil {
		return 0, false
	}

	switch {
	case f.Unit == nil || *f.Unit == unitMHz:
	case *f.Unit == unitKHz:
		v /= kHzPerMHz
	default:
		return 0, false
	}

	return comMHz(v)
}

// comMHz is mhz as a COM radio's channel, and whether it is one: from
// 118.000 to 136.975 MHz, to the kHz, of the 25 kHz channels or the
// names of the 8.33 kHz ones, e.g. 126.950 or 124.005, but none ending in
// 20, 45, 70 or 95 kHz.
func comMHz(mhz float64) (float64, bool) {
	const (
		minKHz, maxKHz = 118000, 136975
		kHzPerMHz      = 1000
		step, block    = 5, 25
		noChannel      = 20
		kHzOff         = 0.01
	)

	if !position.Finite(mhz) {
		return 0, false
	}

	kHz := math.Round(mhz * kHzPerMHz)

	n := int(kHz)
	if math.Abs(mhz*kHzPerMHz-kHz) > kHzOff || n < minKHz || n > maxKHz || n%step != 0 ||
		n%block == noChannel {
		return 0, false
	}

	return kHz / kHzPerMHz, true
}

// rings are a's polygon's, of a Polygon, or a MultiPolygon's polygons,
// each without the corner that closes it, thinned out to
// maxSectorCorners, see thin; false for none, or one with a corner off
// the globe. A polygon goes whole, its outer ring and its holes, or not
// at all: one whose outer ring has fewer than 3 corners, or of more
// rings than maxRings leaves, goes; a hole of fewer covers nothing.
func (a *apiItem) rings() ([]position.Ring, bool) {
	polygons, ok := a.polygons()
	if !ok {
		return nil, false
	}

	var (
		parts [][]position.Ring
		total int
	)

	for _, p := range polygons {
		part, ok := partOf(p)
		if !ok {
			return nil, false
		}

		if len(part) > 0 && total+len(part) <= maxRings {
			parts = append(parts, part)
			total += len(part)
		}
	}

	var rings []position.Ring
	for _, part := range thin(parts, maxSectorCorners) {
		rings = append(rings, part...)
	}

	return rings, len(rings) > 0
}

// partOf is p, a GeoJSON polygon, as its rings, see ringOf: none where
// its outer ring has fewer than 3 corners, without the holes that have;
// false for a corner off the globe.
func partOf(p [][][]float64) ([]position.Ring, bool) {
	var part []position.Ring

	for i, raw := range p {
		ring, ok := ringOf(raw)

		switch {
		case !ok:
			return nil, false
		case len(ring) >= position.MinRing:
			part = append(part, ring)
		case i == 0:
			return nil, true
		}
	}

	return part, true
}

// polygons are a's geometry's polygons, GeoJSON's: a Polygon's alone,
// or a MultiPolygon's; false for another, or one that can't be read.
func (a *apiItem) polygons() ([][][][]float64, bool) {
	var polygons [][][][]float64

	switch a.Geometry.Type {
	case geoPolygon:
		var p [][][]float64
		if json.Unmarshal(a.Geometry.Coordinates, &p) != nil {
			return nil, false
		}

		polygons = [][][][]float64{p}
	case geoMultiPolygon:
		if json.Unmarshal(a.Geometry.Coordinates, &polygons) != nil {
			return nil, false
		}
	default:
		return nil, false
	}

	return polygons, true
}

// ringOf is raw, GeoJSON's ring, longitude first, as a position.Ring,
// without its last corner where it repeats the first; false for one with
// a corner off the globe.
func ringOf(raw [][]float64) (position.Ring, bool) {
	ring := make(position.Ring, 0, len(raw))

	for _, c := range raw {
		if !onGlobe(c) {
			return nil, false
		}

		ring = append(ring, [2]float64{c[1], c[0]})
	}

	if n := len(ring); n > 1 && ring[0] == ring[n-1] {
		ring = ring[:n-1]
	}

	return ring, true
}

// thin is parts, each a polygon's outer ring and its holes, with every
// k-th corner only of each ring, the smallest k that leaves about
// maxCorners of them all, at most one more for each ring. A part whose
// outer ring is left with fewer than 3 goes whole; a hole that would is
// kept as it is, so that no hole goes while its outer ring stays.
// Within maxCorners, parts are as they are.
func thin(parts [][]position.Ring, maxCorners int) [][]position.Ring {
	total := 0

	for _, part := range parts {
		for _, r := range part {
			total += len(r)
		}
	}

	if total <= maxCorners {
		return parts
	}

	stride := (total + maxCorners - 1) / maxCorners
	out := make([][]position.Ring, 0, len(parts))

	for _, part := range parts {
		outer := every(part[0], stride)
		if len(outer) < position.MinRing {
			continue
		}

		kept := []position.Ring{outer}

		for _, hole := range part[1:] {
			thinned := every(hole, stride)
			if len(thinned) < position.MinRing {
				thinned = hole
			}

			kept = append(kept, thinned)
		}

		out = append(out, kept)
	}

	return out
}

// every is every k-th corner of r, from its first.
func every(r position.Ring, k int) position.Ring {
	out := make(position.Ring, 0, len(r)/k+1)
	for i := 0; i < len(r); i += k {
		out = append(out, r[i])
	}

	return out
}
