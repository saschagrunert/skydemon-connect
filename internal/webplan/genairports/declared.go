package main

import (
	"fmt"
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
}

// aixmDirection is one of a runway's two.
type aixmDirection struct {
	ID     string   `xml:"identifier"`
	Name   string   `xml:"timeSlice>RunwayDirectionTimeSlice>designator"`
	Runway aixmLink `xml:"timeSlice>RunwayDirectionTimeSlice>usedRunway"`
}

// aixmDeclared is a place on a runway, with how much of it is declared from there
// on in a direction.
type aixmDeclared struct {
	On  aixmLink `xml:"onRunway"`
	All []struct {
		Kind   string `xml:"type"`
		Metres string `xml:"declaredValue>RunwayDeclaredDistanceValue>distance"`
	} `xml:"associatedDeclaredDistance>RunwayDeclaredDistance"`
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
				Hours: one.hoursOf(), Page: "", Declared: map[string]declared{},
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

	withDeclared(out, runways)

	return out, withPages(out, filepath.Join(folder, "aip.js"))
}

// withDeclared gives the fields the declared distances of a data set of runways.
func withDeclared(fields map[string]*dfsField, members []aixmMember) {
	const uuid = "urn:uuid:"

	runways, directions := map[string]string{}, map[string]*aixmDirection{}

	for i := range members {
		if one := members[i].Runway; one != nil {
			runways[uuid+one.ID] = one.Field.Name
		}

		if one := members[i].Direction; one != nil {
			directions[uuid+one.ID] = one
		}
	}

	for i := range members {
		one := members[i].Declared
		if one == nil || directions[one.On.To] == nil {
			continue
		}

		direction := directions[one.On.To]

		field := fields[runways[direction.Runway.To]]
		if field == nil {
			continue
		}

		field.Declared[direction.Name] = field.Declared[direction.Name].most(one.metres())
	}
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
			fields[code] = &dfsField{Hours: "", Page: "", Declared: nil}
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
