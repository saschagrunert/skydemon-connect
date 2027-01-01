package webplan

import (
	"math"
	"slices"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

const (
	// sectorHead begins the line of a sector of a FIS in a file of airports:
	// who answers there, on which frequency, or more with a space between them,
	// its lower and its upper limit in feet and its outlines and their holes, with
	// a semicolon between them, follow. Each of those is its corners, e.g. "50.1
	// 7.25", with a comma between them.
	sectorHead   = "S\t"
	sectorFields = 6
	// fisEachNM is how far apart a flight is looked at for the sector it is in.
	fisEachNM = 1.0
	// fisLeastNM is how much of a flight a sector has to have to be worth a call,
	// and noFISLeastNM how long it has to be out of all of them to be told so.
	fisLeastNM   = 3.0
	noFISLeastNM = 10.0
)

// fisSector is where a flight information service answers on a frequency.
type fisSector struct {
	Name, MHz        string
	LowerFt, UpperFt float64
	// Rings are its outlines and their holes, South and North the latitudes that is between, and
	// Km2 its area.
	Rings        []position.Ring
	South, North float64
	Km2          float64
}

// sectorOf reads the line of a sector, and reports whether it is one.
func sectorOf(line string) (fisSector, bool) {
	fields := strings.Split(line, "\t")
	if len(fields) != sectorFields {
		return fisSector{}, false
	}

	lower, lowerErr := strconv.Atoi(fields[3])
	upper, upperErr := strconv.Atoi(fields[4])
	out := fisSector{
		Name: fields[1], MHz: fields[2], LowerFt: float64(lower), UpperFt: float64(upper),
		Rings: nil, South: math.Inf(1), North: math.Inf(-1), Km2: 0,
	}

	for text := range strings.SplitSeq(fields[5], ";") {
		ring, ok := ringOf(text)
		if !ok {
			return fisSector{}, false
		}

		for _, corner := range ring {
			out.South, out.North = min(out.South, corner[0]), max(out.North, corner[0])
		}

		out.Rings = append(out.Rings, ring)
	}

	out.Km2 = position.AreaKm2(out.Rings)

	return out, lowerErr == nil && upperErr == nil && out.Name != "" && out.MHz != ""
}

// ringOf reads the corners of a ring, and reports whether it is one.
func ringOf(text string) (position.Ring, bool) {
	var out position.Ring

	for corner := range strings.SplitSeq(text, ",") {
		first, second, _ := strings.Cut(corner, " ")
		lat, latErr := strconv.ParseFloat(first, degreesBits)
		lon, lonErr := strconv.ParseFloat(second, degreesBits)

		if latErr != nil || lonErr != nil || !position.ValidLatLon(lat, lon) {
			return nil, false
		}

		out = append(out, [2]float64{lat, lon})
	}

	return out, len(out) >= position.MinRing
}

// has reports whether a position at an altitude is in f.
func (f *fisSector) has(lat, lon, ft float64) bool {
	return lat >= f.South && lat <= f.North && ft >= f.LowerFt && ft <= f.UpperFt &&
		position.InPolygon(lat, lon, f.Rings)
}

// fisAt is the sector of the FIS at a position, the smallest where there are
// more, nil for none known.
func (a *places) fisAt(lat, lon, ft float64) *fisSector {
	var out *fisSector

	for i := range a.FIS {
		one := &a.FIS[i]
		if (out == nil || one.Km2 < out.Km2) && one.has(lat, lon, ft) {
			out = one
		}
	}

	return out
}

// fisRun is a part of a flight with one FIS, nil where none is known.
type fisRun struct {
	Of *fisSector
	// Leg is the one it begins on, by the index of the point that goes to, From
	// how far along that, and NM how long it is.
	Leg      int
	From, NM float64
}

// asBefore reports whether the pilot stays on the frequency of before.
func (r *fisRun) asBefore(before *fisRun) bool {
	if r.Of == nil || before.Of == nil {
		return r.Of == before.Of
	}

	return r.Of.Name == before.Of.Name && r.Of.MHz == before.Of.MHz
}

// worth is how long r is for what it has to be to be told.
func (r *fisRun) worth() float64 {
	if r.Of == nil {
		return r.NM / noFISLeastNM
	}

	return r.NM / fisLeastNM
}

// fisOf are the stations of the FIS to call on the legs of s, by the index of
// the point each goes to, where one begins: on a VFR flight, as an IFR one is
// told whom to call. It is nil where none is known all the way.
func (p *Planner) fisOf(s *sums) map[int][]LegFIS {
	if p.places == nil || len(p.places.FIS) == 0 || s.Pick.Route.Head.Rules != RulesVFR {
		return nil
	}

	runs := callable(p.fisRuns(s))
	if !slices.ContainsFunc(runs, func(r fisRun) bool { return r.Of != nil }) {
		return nil
	}

	out := map[int][]LegFIS{}

	for _, run := range runs {
		one := LegFIS{Name: "", MHz: []string{}, After: whole(run.From)}
		if run.Of != nil {
			one.Name, one.MHz = run.Of.Name, strings.Fields(run.Of.MHz)
		}

		out[run.Leg] = append(out[run.Leg], one)
	}

	return out
}

// fisRuns are the parts of s by the FIS there, however short.
func (p *Planner) fisRuns(s *sums) []fisRun {
	var out []fisRun

	for leg := 1; leg < len(s.Way); leg++ {
		long := s.NM[leg] - s.NM[leg-1]
		parts := math.Ceil(long / fisEachNM)

		for i := range int(parts) {
			part := (float64(i) + 0.5) / parts //nolint:mnd // its middle
			lat, lon := partOf(&s.Way[leg-1].Point, &s.Way[leg].Point, part)

			out = append(out, fisRun{
				Of:  p.places.fisAt(lat, lon, float64(s.Levels[leg-1])),
				Leg: leg, From: float64(i) / parts * long, NM: long / parts,
			})
		}
	}

	return inARow(out)
}

// inARow are the runs with those on one frequency in a row as one.
func inARow(runs []fisRun) []fisRun {
	var out []fisRun

	for _, run := range runs {
		if last := len(out) - 1; last >= 0 && run.asBefore(&out[last]) {
			out[last].NM += run.NM
		} else {
			out = append(out, run)
		}
	}

	return out
}

// callable are the runs without those too short to change the frequency for: the
// one before goes on there, or the one behind begins with the flight.
func callable(runs []fisRun) []fisRun {
	for len(runs) > 1 {
		least := 0

		for i := range runs {
			if runs[i].worth() < runs[least].worth() {
				least = i
			}
		}

		if runs[least].worth() >= 1 {
			break
		}

		if least > 0 {
			runs[least-1].NM += runs[least].NM
		} else {
			runs[1].Leg, runs[1].From = runs[0].Leg, runs[0].From
			runs[1].NM += runs[0].NM
		}

		runs = inARow(slices.Delete(runs, least, least+1))
	}

	return runs
}

// radioKind is what a frequency of an airfield is for, by its letter in the
// file.
func radioKind(letter byte) RadioKind {
	switch letter {
	case 'A':
		return RadioATIS
	case 'W':
		return RadioWeather
	case 'G':
		return RadioGround
	case 'T':
		return RadioTower
	case 'I':
		return RadioInformation
	case 'C':
		return RadioCTAF
	case 'U':
		return RadioUnicom
	case 'M':
		return RadioMulticom
	}

	return RadioRadio
}

// radioOf are the frequencies of the airfield at a point that is called so, in
// the order they are of use in: for a landing the ground comes last. There are
// none of one that is only near, see place.isSurely.
func (p *Planner) radioOf(at *wayPoint, called *pointName, isLanding bool) []Radio {
	out := []Radio{}

	known, named := p.fieldAt(&at.Point)
	if known == nil || !known.isSurely(&at.Point, named) ||
		called.Coded && called.ID != known.Code {
		return out
	}

	for text := range strings.FieldsSeq(known.Radio) {
		kind, mhz := radioKind(text[0]), text[1:]
		if last := len(out) - 1; last >= 0 && out[last].Kind == kind {
			out[last].MHz = append(out[last].MHz, mhz)
		} else {
			out = append(out, Radio{Kind: kind, MHz: []string{mhz}})
		}
	}

	isGround := func(r Radio) bool { return r.Kind == RadioGround }
	if i := slices.IndexFunc(out, isGround); isLanding && i >= 0 {
		out = append(slices.Delete(slices.Clone(out), i, i+1), out[i])
	}

	return out
}
