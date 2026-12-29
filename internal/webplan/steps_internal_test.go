package webplan

import (
	"bytes"
	"fmt"
	"net/url"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// A plan of SimBrief's that climbs on the way is planned so, by its answer
// and by the file saved of it: each leg at its level, begun at the point the
// plan has it at, and told of, unless another altitude is picked. The link
// back gives SimBrief the same changes, also moved.
func TestSimBriefSteps(t *testing.T) {
	t.Parallel()

	answer := simbriefFile(t, "ofp-steps.json")

	plan, err := simbriefPlan(answer)
	if err != nil {
		t.Fatal(err)
	}

	legs := []string{
		"6000/true/false", "6000/true/false", "7000/true/true", "7000/true/false",
		"8000/true/true", "8000/true/false",
	}

	// SkyDemon's file has no names for points that aren't airfields, and no SID
	// or STAR: their legs are at the altitude of the one they are a part of.
	for name, tc := range map[string]struct {
		data          []byte
		first, second string
		legs          []string
	}{
		"SimBrief-answer.xml": {
			[]byte(asXML(t, answer)), "FGHIJ", "PQRST",
			slices.Concat(legs[:1], legs, legs[5:]),
		},
		simbrief.FileName: {
			simbrief.FlightPlan(plan, nil), "501800N0115400E", "493000N0115400E", legs,
		},
	} {
		p := openedPlanner(t)

		_, err := p.openData(name, tc.data)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}

		const altitudes = "Altitudes: FL60, FL70 from FGHIJ, FL80 from PQRST."

		got := planOf(t, p, 0, Picks{})
		if told := (textOf(got.Notes, altitudes) != ""); told !=
			(name != simbrief.FileName) {
			t.Errorf("%s: notes %+v", name, got.Notes)
		}

		legs := make([]string, 0, len(got.Points))

		for _, pt := range got.Points[1:] {
			l := pt.Leg
			legs = append(legs, fmt.Sprintf("%d/%v/%v", l.LevelFt, l.FlightLevel, l.LevelAtEnd))
		}

		if !slices.Equal(legs, tc.legs) {
			t.Errorf("%s: legs %q", name, legs)
		}

		own := p.flights[0].Head.Routes[0].SimBrief
		if name != simbrief.FileName && (own == nil || own.NM == nil || *own.NM != 176 ||
			len(own.Procedures) > 0) {
			t.Errorf("%s: SimBrief's own %+v", name, own)
		}

		link, err := p.simbriefLink(SimBriefLinkArg{
			Flight: p.flights[0].Head.ID, Picks: Picks{}, Now: exampleNow().UnixMilli(),
		})
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}

		u, err := url.Parse(link.URL)
		if err != nil {
			t.Fatal(err)
		}

		if route := u.Query().Get("route"); strings.Count(route, "/F") != 2 ||
			!strings.Contains(route, tc.first+"/F070 DCT ") ||
			!strings.Contains(route, tc.second+"/F080 DCT ") ||
			u.Query().Get("fl") != "6000" || link.Level != "FL60" || link.Steps {
			t.Errorf("%s: %+v", name, link)
		}

		testStepsMoved(t, p, name)
	}

	// Both procedures, and the way that SimBrief plans with them.
	made, err := simbriefRoute(plan, nil, nil)
	if err != nil {
		t.Fatal(err)
	}

	if !slices.Contains(textsOf(made.Notes), Note{
		NoteProcedures, "SimBrief's SID ABCDE3N and STAR UVWXY2B are counted here. Load them " +
			"in the avionics: SkyDemon's route is without them, so 4 NM shorter.", false,
	}) {
		t.Errorf("notes: %+v", made.Notes)
	}

	// Changes left out are to check.
	plan, err = simbriefPlan(bytes.ReplaceAll(answer, []byte("/0080"), []byte("/0090")))
	if err != nil {
		t.Fatal(err)
	}

	made, err = simbriefRoute(plan, nil, nil)
	if err != nil {
		t.Fatal(err)
	}

	if !slices.ContainsFunc(textsOf(made.Notes), func(n Note) bool {
		return n.Code == NoteLevel && n.Check && strings.Contains(n.Text, " are left out, as ")
	}) {
		t.Errorf("notes: %+v", made.Notes)
	}
}

// testStepsMoved picks p's flight, from FL60 to FL80, 2,000 ft higher and 4,000
// ft lower: its file has all its changes, and so does the link, as long as
// they are flight levels.
func testStepsMoved(t *testing.T, p *Planner, name string) {
	t.Helper()

	for _, tc := range []struct {
		altitude     string
		levels       []string
		level, first string
		steps        bool
	}{
		{"8000", []string{"FL80", "FL90", "FL100"}, "FL80", "fl=8000&", false},
		{"2000", []string{"2000", "3000", "4000"}, "2,000 ft", "fl=2000&", true},
	} {
		picks, id := Picks{Altitude: tc.altitude}, p.flights[0].Head.ID
		if notes := planOf(t, p, 0, picks).Notes; textOf(notes, "Altitudes: ") != "" {
			t.Errorf("%s at %s: notes %+v", name, tc.level, notes)
		}

		_, data, err := p.skydemon(FlightArg{Flight: id, Picks: picks, Now: testNow})
		if file := string(data); err != nil ||
			!strings.Contains(file, ` Level="`+tc.levels[0]+`" Rules=`) ||
			strings.Count(file, `Level="`+tc.levels[1]+`" LevelChange="F"`) != 1 ||
			strings.Count(file, `Level="`+tc.levels[2]+`" LevelChange="F"`) != 1 {
			t.Errorf("%s at %s: %v\n%s", name, tc.level, err, file)
		}

		link, err := p.simbriefLink(SimBriefLinkArg{
			Flight: id, Picks: picks, Now: exampleNow().UnixMilli(),
		})
		if err != nil || link.Level != tc.level || link.Steps != tc.steps ||
			!strings.Contains(link.URL, tc.first) ||
			strings.Contains(link.URL, "%2FF090+") == tc.steps ||
			strings.Contains(link.URL, "%2FF100+") == tc.steps {
			t.Errorf("%s at %s: %+v, %v", name, tc.level, link, err)
		}
	}
}

// SimBrief gets a route's changes only where the first leg is at the route's
// own altitude, whatever its rules: that is the one it is said to get either
// way.
func TestSimBriefLinkFrom(t *testing.T) {
	t.Parallel()

	plan, err := simbriefPlan(simbriefFile(t, "ofp-steps.json"))
	if err != nil {
		t.Fatal(err)
	}

	for _, want := range []struct {
		rules, level string
		steps        bool
	}{
		{"Vfr", "FL60", false},
		{"Mixed", "FL60", false},
		{"Vfr", "FL80", true},
		{"Mixed", "FL80", true},
	} {
		// The route's own altitude is the first leg's, or the last one's.
		file := strings.NewReplacer(
			`Level="FL60" Rules="Mixed"`, `Level="`+want.level+`" Rules="`+want.rules+`"`,
			`Level="MSL"`, `Level="FL60"`,
		).Replace(string(simbrief.FlightPlan(plan, nil)))

		p := openedPlanner(t)

		_, err := p.openData("a.flightplan", []byte(file))
		if err != nil {
			t.Fatal(err)
		}

		link, err := p.simbriefLink(SimBriefLinkArg{
			Flight: p.flights[0].Head.ID, Picks: Picks{}, Now: exampleNow().UnixMilli(),
		})
		if err != nil {
			t.Fatal(err)
		}

		if link.Level != want.level || link.Steps != want.steps ||
			strings.Contains(link.URL, "%2FF070") == want.steps ||
			!strings.Contains(link.URL, "fl="+want.level[2:]+"00&") {
			t.Errorf("%s at %s: %+v", want.rules, want.level, link)
		}
	}
}
