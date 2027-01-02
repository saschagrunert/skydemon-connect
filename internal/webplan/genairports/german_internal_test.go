package main

import (
	"strconv"
	"strings"
	"testing"
)

// strip is a runway with what it is made of, its course off its number, its slope
// and its displaced thresholds.
func strip(ident, name string, lengthM int, rest ...string) runway {
	parts := append([]string{name, strconv.Itoa(lengthM)}, rest...)
	for len(parts) <= higherAt {
		parts = append(parts, "")
	}

	return runway{ident: ident, lengthM: lengthM, isLit: false, parts: parts}
}

// The runways of Germany's airfields go by DFS's names, each by the likeliest of
// them, and those that are there twice by OurAirports are so once.
func TestWithGerman(t *testing.T) {
	t.Parallel()

	const grass, asphalt = "grass", "asphalt"

	none := fits{Named: 0, Double: 0, Alone: 0, Filled: 0}

	for name, tc := range map[string]struct {
		own, theirs []runway
		want        string
		fits        fits
	}{
		"as it is": {
			[]runway{strip("a", "08", 800, asphalt, "3")},
			[]runway{strip("", "08", 790, asphalt, "-2")},
			"08 800 asphalt 3", none,
		},
		"by the number beside": {
			[]runway{strip("a", "07", 800, asphalt, "3", "4", "100")},
			[]runway{strip("", "08", 790, asphalt, "-2")},
			"08 800 asphalt -2 4 100",
			fits{Named: 1, Double: 0, Alone: 0, Filled: 0},
		},
		"over north": {
			[]runway{strip("a", "01", 800, grass, "3", "4", "100", "50")},
			[]runway{strip("", "18", 800, grass, "5")},
			"18 800 grass 5 -4 50 100",
			fits{Named: 1, Double: 0, Alone: 0, Filled: 0},
		},
		"two numbers off": {
			[]runway{strip("a", "06", 800, asphalt)},
			[]runway{strip("", "08", 800, asphalt)},
			"06 800 asphalt",
			fits{Named: 0, Double: 0, Alone: 1, Filled: 0},
		},
		"grass beside it": {
			[]runway{strip("a", "08L", 790, asphalt), strip("a", "08R", 600, grass)},
			[]runway{strip("", "08G", 610, grass), strip("", "08", 800, asphalt)},
			"08 790 asphalt, 08G 600 grass",
			fits{Named: 2, Double: 0, Alone: 0, Filled: 0},
		},
		"made of nobody knows what": {
			[]runway{strip("a", "08", 800, "")},
			[]runway{strip("", "08", 800, grass)},
			"08 800 grass", none,
		},
		"without a number": {
			[]runway{strip("a", "", 800, grass)},
			[]runway{strip("", "08", 800, grass)},
			" 800 grass",
			fits{Named: 0, Double: 0, Alone: 1, Filled: 0},
		},
		// By the name alone 13G would be the long one.
		"the length before the name": {
			[]runway{strip("a", "13L", 600, grass), strip("a", "13G", 250, grass)},
			[]runway{strip("", "13G", 600, grass)},
			"13G 600 grass",
			fits{Named: 1, Double: 1, Alone: 0, Filled: 0},
		},
		"both of one length": {
			[]runway{strip("a", "13L", 600, grass), strip("a", "13R", 590, grass)},
			[]runway{strip("", "13L", 590, grass), strip("", "13R", 600, grass)},
			"13L 600 grass, 13R 590 grass", none,
		},
		"by an old number, too": {
			[]runway{strip("a", "07", 810, asphalt), strip("a", "08", 800, asphalt)},
			[]runway{strip("", "08", 800, asphalt)},
			"08 800 asphalt",
			fits{Named: 0, Double: 1, Alone: 0, Filled: 0},
		},
		"another one beside it": {
			[]runway{strip("a", "08L", 800, asphalt), strip("a", "08R", 400, asphalt)},
			[]runway{strip("", "08L", 800, asphalt)},
			"08L 800 asphalt, 08R 400 asphalt", none,
		},
		"none of its own": {
			nil,
			[]runway{strip("", "08", 800, asphalt), strip("", "12", 400, grass)},
			"08 800 asphalt, 12 400 grass",
			fits{Named: 0, Double: 0, Alone: 0, Filled: 1},
		},
	} {
		// One of another country has the same code, and DFS nothing of the last.
		fields := []place{
			{ident: "a", code: "EDXA", country: germany},
			{ident: "b", code: "EDXA", country: "US"},
			{ident: "c", code: "EDXC", country: germany},
		}
		runways := &list[runway]{kept: tc.own}

		got := withGerman(fields, runways, map[string]*dfsField{
			"EDXA": {Runways: tc.theirs}, "EDXB": {Runways: tc.theirs},
		})
		if got != tc.fits {
			t.Errorf("%s: %+v, want %+v", name, got, tc.fits)
		}

		all := make([]string, len(runways.kept))
		for i := range runways.kept {
			all[i] = strings.TrimRight(strings.Join(runways.kept[i].parts, " "), " ")

			if runways.kept[i].ident != "a" {
				t.Errorf("%s: one of %q", name, runways.kept[i].ident)
			}
		}

		if said := strings.Join(all, ", "); said != tc.want {
			t.Errorf("%s: %q, want %q", name, said, tc.want)
		}
	}
}

// DFS's runways are as long as they say, or as is declared of them, and those for
// helicopters alone are none.
func TestTheirRunways(t *testing.T) {
	t.Parallel()

	link := func(id string) aixmLink { return aixmLink{To: "urn:uuid:" + id} }
	runway := func(id, field, kind, metres, surface string) aixmMember {
		return aixmMember{Runway: &aixmRunway{
			ID: id, Field: aixmLink{Name: field}, Type: kind, Metres: metres, Surface: surface,
		}}
	}
	direction := func(id, name, course, of string) aixmMember {
		return aixmMember{Direction: &aixmDirection{
			ID: id, Name: name, Course: course, Runway: link(of),
		}}
	}
	declares := func(of, metres string) aixmMember {
		return aixmMember{Declared: &aixmDeclared{
			On: link(of), All: []aixmDistance{{Kind: "TORA", Metres: metres}},
		}}
	}

	members := []aixmMember{
		runway("r1", "EDXA", "RWY", "799.6", "ASPH"),
		direction("d1", "26", "263.5", "r1"),
		direction("d2", "08", "83.5", "r1"),
		runway("r2", "EDXA", "", "", "GRASS"),
		direction("d3", "08G", "", "r2"),
		declares("d3", "610"),
		runway("r3", "EDXA", "FATO", "800", ""),
		direction("d4", "15", "150", "r3"),
		declares("d4", "500"),
		// Of no airfield known, without a name, and without a length.
		runway("r4", "EDXX", "", "800", ""),
		direction("d5", "15", "150", "r4"),
		declares("d5", "500"),
		runway("r5", "EDXA", "", "800", ""),
		runway("r6", "EDXA", "", "", ""),
		direction("d6", "15", "150", "r6"),
	}

	field := &dfsField{Declared: map[string]declared{}}
	withTheirRunways(map[string]*dfsField{"EDXA": field}, members)

	all := make([]string, len(field.Runways))
	for i := range field.Runways {
		all[i] = field.Runways[i].text()
	}

	if got := strings.Join(all, ", "); got != "08 800 asphalt 4, 08G 610 grass" {
		t.Errorf("runways %q", got)
	}

	if len(field.Declared) != 1 || field.Declared["08G"].Takeoff != 610 {
		t.Errorf("declared %v", field.Declared)
	}
}
