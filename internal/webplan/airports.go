package webplan

import (
	"cmp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// The file of airports is text in UTF-8, a line each, its fields with a tab
// between them. The first is "airports" and the day of the data, e.g.
// 2026-12-24. Then each place: its kind, see placeKind, its code, its name,
// its latitude and longitude in degrees, and its elevation in feet, empty
// where not known. Of an airfield its runways follow, with a comma between
// them, see runwaysOf, and the country it is in, by its ISO 3166-1 alpha-2
// code: neither in a file of a page before, which a browser may have kept. Of a
// reporting point the codes of the airfields it is for follow, with a space
// between them. It is ordered by latitude, the southernmost first, by which a
// place is found.
const (
	placesHead  = "airports"
	headFields  = 2
	leastFields = 6
	mostFields  = 8
	placeKindAt = 0
	placeCodeAt = 1
	placeNameAt = 2
	placeLatAt  = 3
	placeLonAt  = 4
	placeElevAt = 5
	placeMoreAt = 6
	placeLandAt = 7
	degreesBits = 64
)

// kindSmall is an airfield without runways in the file, a heliport or a
// water aerodrome, see place.Small, and kindReports one that is likely to have
// METARs and TAFs, see place.Reports. kindServed is a VOR in service, see
// place.Served.
const (
	kindSmall   = "H"
	kindReports = "M"
	kindServed  = "N"
)

// placeKind is the kind of a place in the file. The page's own, see
// genairports, has airfields, radio aids and reporting points; the example's has
// a waypoint too, which SkyDemon's files give no name of.
func placeKind(s string) (PointKind, bool) {
	switch s {
	case "A", kindSmall, kindReports:
		return PointAerodrome, true
	case "V", kindServed:
		return PointRadioAid, true
	case "R":
		return PointReportingPoint, true
	case "W":
		return PointWaypoint, true
	}

	return "", false
}

// How near a place is to a point of a route to be it: an airfield as far as
// its runways reach, anything else but for a rounded position.
// A heliport counts as smallFartherM farther than it is, so that one on an
// airfield isn't taken for it.
// SkyDemon has reporting points where openAIP does, within metres in the routes
// tried: two may be half a mile apart, and a wrong name is worse than a number.
const (
	airfieldWithinM  float64 = 2 * position.MetersPerNM
	pointWithinM     float64 = position.MetersPerNM / 2
	reportingWithinM float64 = position.MetersPerNM / 5
	smallFartherM    float64 = position.MetersPerNM / 2
)

// places are those of a file of airports, by latitude, the southernmost
// first.
type places struct {
	All []place
	// Example is that they are the example's own, which has a waypoint, too, see
	// placeKind: what it names, no other page knows.
	Example bool
}

// readPlaces reads a file of airports. An error is a problemError.
func readPlaces(data []byte) (*places, error) {
	head, rest, _ := strings.Cut(string(data), "\n")

	fields := strings.Split(strings.TrimSuffix(head, "\r"), "\t")
	if len(fields) != headFields || fields[0] != placesHead {
		return nil, problem(ProblemDamaged, "no file of airports")
	}

	// The day of the data.
	_, err := time.Parse(time.DateOnly, fields[1])
	if err != nil {
		return nil, problem(ProblemDamaged, err.Error())
	}

	out := &places{All: make([]place, 0, strings.Count(rest, "\n"))}

	for line := range strings.Lines(rest) {
		line = strings.TrimRight(line, "\r\n")

		one, ok := placeOf(line)
		if !ok {
			return nil, problem(ProblemDamaged, "line "+strconv.Quote(line))
		}

		out.All = append(out.All, one)
	}

	if !slices.IsSortedFunc(out.All, byLat) {
		return nil, problem(ProblemDamaged, "airports not by latitude")
	}

	out.Example = slices.ContainsFunc(out.All, func(one place) bool {
		return one.Kind == PointWaypoint
	})

	return out, nil
}

// byLat orders places by their latitude.
func byLat(a, b place) int { return cmp.Compare(a.Lat, b.Lat) }

// placeOf reads a line of a file of airports, and reports whether it is one.
func placeOf(line string) (place, bool) {
	fields := strings.Split(line, "\t")
	if len(fields) < leastFields || len(fields) > mostFields {
		return place{}, false
	}

	kind, ok := placeKind(fields[placeKindAt])
	lat, latErr := strconv.ParseFloat(fields[placeLatAt], degreesBits)
	lon, lonErr := strconv.ParseFloat(fields[placeLonAt], degreesBits)

	if !ok || latErr != nil || lonErr != nil || !position.ValidLatLon(lat, lon) {
		return place{}, false
	}

	out := place{
		Kind:        kind,
		Small:       fields[placeKindAt] == kindSmall,
		Reports:     fields[placeKindAt] == kindReports,
		Served:      fields[placeKindAt] == kindServed,
		Code:        fields[placeCodeAt],
		Name:        fields[placeNameAt],
		Lat:         lat,
		Lon:         lon,
		ElevationFt: nil,
		Runways:     "",
		Country:     "",
		Fields:      "",
	}

	// Those a line goes without.
	fields = append(fields, "", "")
	out.Country = fields[placeLandAt]
	out.withMore(fields[placeMoreAt])

	if elev := fields[placeElevAt]; elev != "" {
		ft, err := strconv.Atoi(elev)
		if err != nil {
			return place{}, false
		}

		out.ElevationFt = &ft
	}

	return out, true
}

// withMore gives a the field of its line that is of its kind alone.
func (a *place) withMore(text string) {
	if a.Kind == PointReportingPoint {
		a.Fields = text
	} else {
		a.Runways = text
	}
}

// at is the place of the kind nearest to the position, of those near enough
// to be it, an airfield before a heliport about as near, nil without, and
// with a nil a, before any are read.
func (a *places) at(lat, lon float64, kind PointKind) *place {
	if a == nil {
		return nil
	}

	within := withinM(kind)

	var nearest *place

	band := a.band(lat, within)

	for i := range band {
		one := &band[i]
		if one.Kind != kind {
			continue
		}

		away := position.DistanceM(lat, lon, one.Lat, one.Lon)
		if one.Small {
			away += smallFartherM
		}

		if away <= within {
			nearest, within = one, away
		}
	}

	return nearest
}

// withinM is how near a place of the kind has to be.
func withinM(kind PointKind) float64 {
	switch kind {
	case PointAerodrome:
		return airfieldWithinM
	case PointReportingPoint:
		return reportingWithinM
	case PointRadioAid, PointTown, PointUserWaypoint, PointWaypoint:
	}

	return pointWithinM
}

// band are the places at most within meters north or south of the latitude.
func (a *places) band(lat, within float64) []place {
	south, _ := slices.BinarySearchFunc(a.All, lat, func(p place, lat float64) int {
		if p.Lat < lat && position.LatDistanceM(p.Lat, lat) > within {
			return -1
		}

		return 1
	})
	north, _ := slices.BinarySearchFunc(a.All[south:], lat, func(p place, lat float64) int {
		if p.Lat > lat && position.LatDistanceM(p.Lat, lat) > within {
			return 1
		}

		return -1
	})

	return a.All[south : south+north]
}

// inFull is what stands beside the code of a: its name, or of a reporting point
// the airfields it is for, e.g. "EDSB" of E.
func (a *place) inFull() string { return cmp.Or(a.Name, a.Fields) }

// reporting are the airfields with reports at most within meters of a
// position, the nearest first, and how far each is.
func (a *places) reporting(lat, lon, within float64) []station {
	if a == nil {
		return nil
	}

	var out []station

	band := a.band(lat, within)

	for i := range band {
		one := &band[i]
		if !one.Reports {
			continue
		}

		if away := position.DistanceM(lat, lon, one.Lat, one.Lon); away <= within {
			out = append(out, station{
				Code: one.Code, Name: one.Name, AwayM: away, ElevationFt: one.ElevationFt,
				Known: true, Own: false,
			})
		}
	}

	slices.SortStableFunc(out, func(a, b station) int { return cmp.Compare(a.AwayM, b.AwayM) })

	return out
}

// airports answers airports.
func (p *Planner) airports(_ None, data []byte) (AirportsRead, error) {
	read, err := readPlaces(data)
	if err != nil {
		return AirportsRead{}, err
	}

	p.places = read
	p.regroup()

	fields := 0

	for i := range read.All {
		if read.All[i].Kind == PointAerodrome {
			fields++
		}
	}

	return AirportsRead{Count: fields, List: p.listing()}, nil
}
