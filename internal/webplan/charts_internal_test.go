package webplan

import (
	"net/url"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// routeIn is the route in an address of Charts'.
func routeIn(t *testing.T, address string) string {
	t.Helper()

	u, err := url.Parse(address)
	if err != nil {
		t.Fatal(err)
	}

	return u.Query().Get("route")
}

// Navigraph Charts gets the route of any flight, also as a way back, by a
// SimBrief plan's own codes, and without a registration.
func TestChartsRoute(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		why   string
		with  []string
		open  func(p *Planner)
		index int
		want  string
	}{
		{
			why:  "as planned",
			want: "EDKB DCT 504149N0071833E DCT 502703N0074818E DCT 500317N0083236E DCT EDFE",
		},
		{
			why:  "without a registration",
			with: []string{"D-EXXX", ""},
			want: "EDKB DCT 504149N0071833E DCT 502703N0074818E DCT 500317N0083236E DCT EDFE",
		},
		{
			why:   "a way back",
			open:  func(p *Planner) { addBack(t, p, 0, Picks{}) },
			index: 1,
			want:  "EDFE DCT 500317N0083236E DCT 502703N0074818E DCT 504149N0071833E DCT EDKB",
		},
		{
			why:   "a SimBrief plan",
			open:  func(p *Planner) { openAnswer(t, p) },
			index: 1,
			want:  "EDKB DCT SGB DCT EDFE",
		},
	} {
		t.Run(tc.why, func(t *testing.T) {
			t.Parallel()

			p := openedPlanner(t, opening{Name: exampleFile, With: tc.with})
			if tc.open != nil {
				tc.open(p)
			}

			got, err := p.chartsRoute(
				GroundArg{Flight: p.flights[tc.index].Head.ID, Picks: Picks{}},
			)
			if err != nil || routeIn(t, got.URL) != tc.want || !got.Coded {
				t.Errorf("%+v, %v, want %q", got, err, tc.want)
			}
		})
	}

	_, err := New("").chartsRoute(GroundArg{Flight: "a", Picks: Picks{}})
	if err == nil || problemOf(err).Code != ProblemGone {
		t.Errorf("no flight: %v", err)
	}
}

// A field without a code is its position, which is told.
func TestChartsRouteUncoded(t *testing.T) {
	t.Parallel()

	const text = `<DivelementsFlightPlanner><AircraftReference Name="Glider" Registration="D-EYYY" />` +
		`<PrimaryRoute Start="N505157.30 E0070833.90" Level="3000" CruiseProfile="Best">` +
		`<RhumbLineRoute To="N504921.60 E0063811.50" /></PrimaryRoute></DivelementsFlightPlanner>`

	p := New("test")
	testOpen(t, p, "local.flightplan", []byte(text))

	got, err := p.chartsRoute(GroundArg{Flight: p.flights[0].Head.ID, Picks: Picks{}})
	if err != nil || got.Coded || routeIn(t, got.URL) != "505157N0070834E DCT 504922N0063812E" {
		t.Errorf("%+v, %v", got, err)
	}
}

// A radio aid goes by its ident where a file or a plan opened here has it, or
// the places read have it as in service, an airfield on the way by its code, and
// a fix by its name, also as the route's end. SimBrief has the first two as
// positions.
func TestChartsRouteNames(t *testing.T) {
	t.Parallel()

	const (
		fields = "airports\t2026-12-24\n" +
			"A\tEDAA\tAlpha\t40\t9\t500\nA\tEDEE\tEcho\t44\t9\t\n"
		closed  = fields + "V\tCOL\tCola\t46\t9\t\n"
		served  = fields + "N\tCOL\tCola\t46\t9\t\n"
		unnamed = "EDAA DCT 420000N0090000E DCT EDEE DCT 460000N0090000E DCT 450000N0090000E"
	)

	radio := over('G', 0, "Cola VOR", "COL")
	fixes := []testPoint{over('C', 0, "", "TAKOR"), over('F', 0, "", "TOGRO")}

	for _, tc := range []struct {
		why, places string
		plan        *simbrief.Plan
		files       []string
		want        string
		isPosition  bool
	}{
		{why: "a radio aid of old", places: closed, want: unnamed, isPosition: true},
		{
			why: "one in service", places: served, isPosition: true,
			want: strings.Replace(unnamed, "460000N0090000E", "COL", 1),
		},
		{
			why: "one that only SkyDemon has", places: fields,
			files: []string{testGPX(append(fixes, radio)...)},
			want:  "EDAA DCT TAKOR DCT EDEE DCT COL DCT TOGRO",
		},
		{
			why: "one that SkyDemon has as another", places: served,
			files: []string{testGPX(append(fixes, over('G', 0, "New VOR", "NEW"))...)},
			want:  "EDAA DCT TAKOR DCT EDEE DCT NEW DCT TOGRO",
		},
		{
			why: "one of a SimBrief plan", places: closed, isPosition: true,
			plan: planOver(over('G', 0, "COL", route.TypeRadioAid)),
			want: strings.Replace(unnamed, "460000N0090000E", "COL", 1),
		},
		{
			why: "no ident of a radio aid", places: fields, isPosition: true,
			files: []string{testGPX(over('G', 0, "C", "C"))}, want: unnamed,
		},
	} {
		p := New("test")
		testOpen(t, p, "it", testTypedRoute(map[byte]string{
			'C': route.TypeReporting, 'F': route.TypeReporting, 'G': route.TypeRadioAid,
		}, "ACEGF"))

		for _, file := range tc.files {
			_, err := p.open(OpenArg{Name: "names"}, []byte(file))
			if err != nil {
				t.Fatal(err)
			}
		}

		if tc.plan != nil {
			p.known.addPlan(tc.plan)
		}

		_, err := p.airports(None{}, []byte(tc.places))
		if err != nil {
			t.Fatal(err)
		}

		got, err := p.chartsRoute(GroundArg{Flight: p.flights[0].Head.ID, Picks: Picks{}})
		if err != nil || routeIn(t, got.URL) != tc.want || got.Coded == tc.isPosition {
			t.Errorf("%s: %+v, %v, want %q", tc.why, got, err, tc.want)
		}

		if sent := codesText(p); strings.Contains(sent, "EDEE") {
			t.Errorf("%s: SimBrief gets %q", tc.why, sent)
		}
	}
}
