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
// code: not in a file of a page before, which a browser may have kept. Of a
// reporting point the codes of the airfields it is for follow, with a space
// between them. An airfield's line goes on with its frequencies in MHz, with a
// space between them and each behind the letter of what it is for, see
// radioKind, its facts, see factsOf, its hours, see timesheetsOf, and its page of
// the AIP, see aipPage. The places are ordered by latitude, the southernmost
// first, by which one is found. The sectors of the FIS follow, see sectorHead.
const (
	placesHead   = "airports"
	headFields   = 2
	leastFields  = 6
	mostFields   = 12
	placeKindAt  = 0
	placeCodeAt  = 1
	placeNameAt  = 2
	placeLatAt   = 3
	placeLonAt   = 4
	placeElevAt  = 5
	placeMoreAt  = 6
	placeLandAt  = 7
	placeCallAt  = 8
	placeFactsAt = 9
	placeHoursAt = 10
	placePageAt  = 11
	degreesBits  = 64
)

// kindSmall is an airfield without runways in the file, a heliport or a
// water aerodrome, see place.Small, and kindReports one that is likely to have
// METARs and TAFs, see place.Reports. kindServed is a radio aid in service, see
// place.Served, and kindFix a waypoint of instrument flight, see place.Fix.
// kindExample is the example's own.
const (
	kindSmall   = "H"
	kindReports = "M"
	kindServed  = "N"
	kindFix     = "I"
	kindExample = "W"
)

// placeKind is the kind of a place in the file. The page's own, see
// genairports, has airfields, radio aids, reporting points and waypoints of
// instrument flight; the example's has a waypoint of its own, which SkyDemon's
// files give no name of.
func placeKind(s string) (PointKind, bool) {
	switch s {
	case "A", kindSmall, kindReports:
		return PointAerodrome, true
	case "V", kindServed:
		return PointRadioAid, true
	case "R":
		return PointReportingPoint, true
	case kindFix, kindExample:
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
	// fixWithinM is as the Windows app has it with openAIP's.
	fixWithinM    float64 = 100
	smallFartherM float64 = position.MetersPerNM / 2
)

// places are those of a file of airports, by latitude, the southernmost
// first.
type places struct {
	All []place
	// Example is that they are the example's own, see placeKind: what it names, no
	// other page knows.
	Example bool
	// FIS are the sectors of the flight information services.
	FIS []fisSector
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

	out := &places{All: make([]place, 0, strings.Count(rest, "\n")), Example: false, FIS: nil}

	for line := range strings.Lines(rest) {
		line = strings.TrimRight(line, "\r\n")

		if !out.add(line) {
			return nil, problem(ProblemDamaged, "line "+strconv.Quote(line))
		}
	}

	names := germanNames()

	for i := range out.All {
		if one := &out.All[i]; one.Reports {
			one.Also = names[one.Code]
		}
	}

	for i := range len(out.All) - 1 {
		if out.All[i].Lat > out.All[i+1].Lat {
			return nil, problem(ProblemDamaged, "airports not by latitude")
		}
	}

	return out, nil
}

// add reads a line of a file of airports, and reports whether it is one.
func (a *places) add(line string) bool {
	if strings.HasPrefix(line, sectorHead) {
		sector, ok := sectorOf(line)
		a.FIS = append(a.FIS, sector)

		return ok
	}

	one, ok := placeOf(line)
	a.All = append(a.All, one)
	a.Example = a.Example || strings.HasPrefix(line, kindExample+"\t")

	return ok
}

// placeOf reads the line of a place, and reports whether it is one.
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
		Fix:         fields[placeKindAt] == kindFix,
		Code:        fields[placeCodeAt],
		Name:        fields[placeNameAt],
		Also:        nil,
		Lat:         lat,
		Lon:         lon,
		ElevationFt: nil,
		Runways:     "",
		Country:     "",
		Fields:      "",
		Radio:       "",
		Facts:       "",
		Hours:       "",
		Page:        "",
	}

	// Those a line goes without.
	fields = append(fields, make([]string, mostFields-leastFields)...)
	out.Country, out.Radio = fields[placeLandAt], fields[placeCallAt]
	out.Facts, out.Hours = fields[placeFactsAt], fields[placeHoursAt]
	out.Page = fields[placePageAt]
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

		if away <= within && (!one.Fix || away <= fixWithinM) {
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

	return AirportsRead{Count: fields}, nil
}
