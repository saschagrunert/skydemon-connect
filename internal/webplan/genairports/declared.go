package main

import (
	"fmt"
	"math"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

// aixmLink is a link from one thing of a data set to another one, by its ID, and
// what that is called.
type aixmLink struct {
	To   string `xml:"href,attr"`
	Name string `xml:"title,attr"`
}

// aixmRunway is a runway of DFS's, with the airfield it is of.
type aixmRunway struct {
	ID    string   `xml:"identifier"`
	Field aixmLink `xml:"timeSlice>RunwayTimeSlice>associatedAirportHeliport"`
	// Type is RWY, or FATO for what only helicopters use.
	Type    string `xml:"timeSlice>RunwayTimeSlice>type"`
	Metres  string `xml:"timeSlice>RunwayTimeSlice>nominalLength"`
	Surface string `xml:"timeSlice>RunwayTimeSlice>surfaceProperties>SurfaceCharacteristics>composition"`
}

// aixmDirection is one of a runway's two.
type aixmDirection struct {
	ID     string   `xml:"identifier"`
	Name   string   `xml:"timeSlice>RunwayDirectionTimeSlice>designator"`
	Course string   `xml:"timeSlice>RunwayDirectionTimeSlice>trueBearing"`
	Runway aixmLink `xml:"timeSlice>RunwayDirectionTimeSlice>usedRunway"`
}

// aixmDeclared is a place on a runway, with how much of it is declared from there
// on in a direction.
type aixmDeclared struct {
	On  aixmLink       `xml:"onRunway"`
	All []aixmDistance `xml:"associatedDeclaredDistance>RunwayDeclaredDistance"`
}

// aixmDistance is one of those, TORA or another kind.
type aixmDistance struct {
	Kind   string `xml:"type"`
	Metres string `xml:"declaredValue>RunwayDeclaredDistanceValue>distance"`
}

// declared is how much of a runway there is in a direction, in metres, 0 where
// nobody says: TORA for a takeoff, LDA for a landing.
type declared struct{ Takeoff, Landing int }

// most is the more of each, as of a runway's several places to start from.
func (d declared) most(other declared) declared {
	return declared{
		Takeoff: max(d.Takeoff, other.Takeoff), Landing: max(d.Landing, other.Landing),
	}
}

// dfsField is what DFS has for an airfield.
type dfsField struct {
	// Hours are as the file has them, and Page is that of the AIP, each "" for
	// none.
	Hours, Page string
	// Declared are by the names of the runways' ends.
	Declared map[string]declared
	// Runways are as OurAirports' are, see fitted.
	Runways []runway
}

// dfsFields are DFS's airfields in folder by their codes. Without the folder
// there are none.
func dfsFields(folder string) (map[string]*dfsField, error) {
	fields, err := membersOf(filepath.Join(folder, "airfields.xml"))
	if fields == nil || err != nil {
		return nil, err
	}

	out := map[string]*dfsField{}

	for i := range fields {
		if one := fields[i].Airfield; one != nil && icaoRE.MatchString(one.Code) {
			out[one.Code] = &dfsField{
				Hours: one.hoursOf(), Page: "", Declared: map[string]declared{}, Runways: nil,
			}
		}
	}

	if len(out) == 0 {
		return nil, fmt.Errorf("DFS's airfields: %w", errNone)
	}

	runways, err := membersOf(filepath.Join(folder, "runways.xml"))
	if err != nil {
		return nil, err
	}

	withTheirRunways(out, runways)

	return out, withPages(out, filepath.Join(folder, "aip.js"))
}

// aixmRunways are the runways of a data set, without those for helicopters alone,
// and their directions, by the links to them.
type aixmRunways struct {
	All        map[string]*aixmRunway
	Directions map[string]*aixmDirection
	// Ends are the directions of a runway, by the link to that.
	Ends map[string][]*aixmDirection
}

// linkTo is how the data set names a part of it elsewhere.
func linkTo(id string) string { return "urn:uuid:" + id }

func aixmRunwaysOf(members []aixmMember) aixmRunways {
	const helicopters = "FATO"

	out := aixmRunways{
		All: map[string]*aixmRunway{}, Directions: map[string]*aixmDirection{},
		Ends: map[string][]*aixmDirection{},
	}

	for i := range members {
		if one := members[i].Runway; one != nil && one.Type != helicopters {
			out.All[linkTo(one.ID)] = one
		}

		if one := members[i].Direction; one != nil {
			out.Directions[linkTo(one.ID)] = one
			out.Ends[one.Runway.To] = append(out.Ends[one.Runway.To], one)
		}
	}

	return out
}

// withTheirRunways gives the fields the runways of a data set, and what is declared
// of them.
func withTheirRunways(fields map[string]*dfsField, members []aixmMember) {
	runways := aixmRunwaysOf(members)

	most := runways.declare(fields, members)

	// In the order of the data set, so that the file is the same each time.
	for i := range members {
		one := members[i].Runway
		if one == nil || runways.All[linkTo(one.ID)] == nil || fields[one.Field.Name] == nil {
			continue
		}

		field := fields[one.Field.Name]
		if its, ok := one.runway(runways.Ends[linkTo(one.ID)], most[one.ID]); ok {
			field.Runways = append(field.Runways, its)
		}
	}
}

// declare gives the fields what a data set declares of a's runways, and returns the
// most of each runway, in case it has no length of its own.
func (a *aixmRunways) declare(
	fields map[string]*dfsField, members []aixmMember,
) map[string]int {
	out := map[string]int{}

	for i := range members {
		one := members[i].Declared
		if one == nil || a.Directions[one.On.To] == nil {
			continue
		}

		direction := a.Directions[one.On.To]

		its := a.All[direction.Runway.To]
		if its == nil || fields[its.Field.Name] == nil {
			continue
		}

		known, here := fields[its.Field.Name].Declared, one.metres()
		known[direction.Name] = known[direction.Name].most(here)
		out[its.ID] = max(out[its.ID], here.Takeoff, here.Landing)
	}

	return out
}

// runway is a as OurAirports has them, of its directions and as long as most where
// it has no length, and whether it is one.
func (a *aixmRunway) runway(directions []*aixmDirection, most int) (runway, bool) {
	none := end{number: 0, side: "", course: nil, elevationFt: nil, displacedFt: nil}
	ends := []end{none, none}

	for i, one := range directions[:min(len(directions), len(ends))] {
		ends[i].number, ends[i].side = numberOf(one.Name)
		ends[i].course = number(one.Course)
	}

	length := most
	if metres := number(a.Metres); metres != nil {
		length = int(math.Round(*metres))
	}

	out := runway{
		ident: "", lengthM: length, isLit: false,
		parts: partsOf(length, surfaceOf(a.Surface), ends[0], ends[1]),
	}

	return out, length >= leastM && out.parts[nameAt] != ""
}

// metres are what is declared from a on.
func (a *aixmDeclared) metres() declared {
	out := declared{Takeoff: 0, Landing: 0}

	for _, part := range a.All {
		metres, err := strconv.Atoi(part.Metres)

		switch {
		case err != nil:
		case part.Kind == "TORA":
			out.Takeoff = metres
		case part.Kind == "LDA":
			out.Landing = metres
		}
	}

	return out
}

// pageRE matches a page of the AIP in DFS's list, of an airfield with a code.
var pageRE = regexp.MustCompile(`\{label:"[^{}]*\b(E[DT][A-Z]{2})",value:"([0-9A-F]{4,8})"\}`)

// withPages gives the fields their pages of the AIP by the list at path. Without
// it, and where nothing in it looks as one, as DFS promises neither, there are
// none.
func withPages(fields map[string]*dfsField, path string) error {
	data, err := readIfThere(path)
	if err != nil {
		return err
	}

	for _, match := range pageRE.FindAllStringSubmatch(string(data), -1) {
		code, page := match[1], match[2]
		if fields[code] == nil {
			fields[code] = &dfsField{Hours: "", Page: "", Declared: nil, Runways: nil}
		}

		fields[code].Page = page
	}

	return nil
}

// shorter is how much of r, whose runways are as the file has them, there is
// where d is less than that, 0 for where it isn't: OurAirports may know better
// how long it is, but not that less of it may be used.
func (r *runway) shorter(name string, d declared) declared {
	// worth is from how much on it is told, and least what no runway is below.
	const worth, least = 10, leastM

	lower, _ := strconv.Atoi(r.parts[lowerAt])
	higher, _ := strconv.Atoi(r.parts[higherAt])

	displaced := lower
	if name != r.parts[nameAt] {
		displaced = higher
	}

	out := declared{Takeoff: 0, Landing: 0}
	if d.Takeoff >= least && d.Takeoff <= r.lengthM-worth {
		out.Takeoff = d.Takeoff
	}

	if d.Landing >= least && d.Landing <= r.lengthM-displaced-worth {
		out.Landing = d.Landing
	}

	return out
}

// names are those of r's two ends, as the file and DFS have them, nil for a
// runway without a number.
func (r *runway) names() []string {
	name := r.parts[nameAt]
	if name == "" {
		return nil
	}

	side := strings.TrimLeft(name, "0123456789")

	number, err := strconv.Atoi(strings.TrimSuffix(name, side))
	if err != nil {
		return nil
	}

	return []string{name, fmt.Sprintf("%02d%s", other(number), otherSide(side))}
}

// declaredText are the declared distances of an airfield as the file has them,
// see webplan's factsOf, e.g. "T08:610 N26:510", where they are less than its
// runways.
func declaredText(runways []runway, its func(r *runway, name string) declared) []string {
	var out []string

	for i := range runways {
		one := &runways[i]

		for _, name := range one.names() {
			less := one.shorter(name, its(one, name))
			if less.Takeoff > 0 {
				out = append(out, fmt.Sprintf(factTakeoff+"%s:%d", name, less.Takeoff))
			}

			if less.Landing > 0 {
				out = append(out, fmt.Sprintf(factLanding+"%s:%d", name, less.Landing))
			}
		}
	}

	return out
}
