package webplan

import (
	"bytes"
	"fmt"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// namedRoute is a route over a point of each of SkyDemon's types, by the
// letters of testRoute.
func namedRoute() []byte {
	return testTypedRoute(map[byte]string{
		'C': route.TypeReporting, 'D': route.TypeUnknown, 'E': route.TypeTown,
		'F': route.TypeUserWaypoint, 'G': route.TypeRadioAid,
	}, "ACDEFGB")
}

// namedAirports are the places known of namedRoute.
const namedAirports = "airports\t2026-12-24\n" +
	"A\tEDAA\tAlpha\t40\t9\t500\nA\tEDBB\tBravo\t41\t9\t\nV\tCOL\tCola\t46\t9\t\n"

// over is a point of a letter of testRoute's, north of it by so many meters.
func over(letter byte, north float64, name, sym string) testPoint {
	return testPoint{
		Lat: 40 + float64(letter-'A') + north/position.MetersPerNM/60, Lon: 9, Name: name, Sym: sym,
	}
}

// planOver is a SimBrief plan of the points, each of the type its sym is.
func planOver(points ...testPoint) *simbrief.Plan {
	plan := &simbrief.Plan{}

	for _, p := range points {
		plan.Points = append(plan.Points, simbrief.Point{
			Ident: p.Name, Lat: p.Lat, Lon: p.Lon, Type: p.Sym,
		})
	}

	return plan
}

// pointsText are the names of the points of the first route open, those
// between its ends.
func pointsText(p *Planner) string {
	points := p.pointsOf(p.files[0].Routes[0])
	out := make([]string, 0, len(points))

	for _, name := range points[1 : len(points)-1] {
		text := fmt.Sprintf("%s: %s", name.ID, name.Kind)
		if name.Name != "" {
			text += ", " + name.Name
		}

		if !name.Coded {
			text = "(" + text + ")"
		}

		out = append(out, text)
	}

	return strings.Join(out, "\n")
}

// codesText are the codes SimBrief gets for these points.
func codesText(p *Planner) string {
	r := p.files[0].Routes[0]

	return strings.Join(p.codesOf(r, r.Route), " ")
}

// A point is called as the first file that has a name for it has it, and
// SimBrief is told only what it knows a point by.
func TestNamedPoints(t *testing.T) {
	t.Parallel()

	const (
		nameless = "(1: Reporting point)\n(2: Waypoint)\n(3: Town)\n(4: User waypoint)\nCOL: Radio aid, Cola"
		plain    = "EDAA      EDBB"
	)

	for _, tc := range []struct {
		why   string
		plan  *simbrief.Plan
		files []string
		want  string
		codes string
	}{
		{why: "no names", want: nameless, codes: plain},
		{
			why: "SkyDemon's .gpx",
			files: []string{testGPX(
				over('A', 0, "Alpha Field", "EDAA"), over('C', 0, "", "ABAMO"), over('D', 0.1, "", "LIMBU"),
				over('E', 0, "Neuau", ""), over('F', 0, "Mill at the dam", ""), over('G', 0, "Cola VOR", "COL"),
				over('B', 0, "Bravo Field", "EDBB"),
			)},
			want: "ABAMO: Waypoint\nLIMBU: Waypoint\nNeuau: Town\nMill at the dam: User waypoint\n" +
				"COL: Radio aid, Cola VOR",
			codes: "EDAA ABAMO LIMBU   COL EDBB",
		},
		{
			// A point's name in full is never a fix's, and an ident alone may
			// be made up for a town and a waypoint of the pilot's.
			why: "a .gpx of what wasn't seen yet",
			files: []string{testGPX(
				over('C', 0, "ALPHA", "ALPHA"), over('D', 0, "", "DF123"), over('E', 0, "", "NEUAU"),
				over('F', 0, "", "MILLX"), over('G', 0, "Another name", "VOR"),
			)},
			want: "ALPHA: Reporting point\nDF123: Waypoint\n(3: Town)\n(4: User waypoint)\n" +
				"COL: Radio aid, Cola",
			codes: plain,
		},
		{
			why: "another program's .gpx",
			files: []string{strings.ReplaceAll(testGPX(
				over('C', 0, "ABAMO", "LIMBU"), over('F', 0, "Mill", ""),
			), "SkyDemon for iPhone", "Another")},
			want:  "ABAMO: Reporting point\n(2: Waypoint)\n(3: Town)\nMill: User waypoint\nCOL: Radio aid, Cola",
			codes: plain,
		},
		{
			why: "Garmin's .fpl",
			files: []string{testFPL(
				over('A', 0, "EDAA", "AIRPORT"), over('C', 0, "ABAMO", "INT"), over('D', 0, "ECHOX", "INT-VRP"),
				over('E', 0, "NEUAU", "INT"), over('F', 0, "MILLX", "USER WAYPOINT"), over('G', 0, "COL", "VOR"),
			)},
			want: "ABAMO: Waypoint\nECHOX: Waypoint\n(3: Town)\n(4: User waypoint)\n" +
				"COL: Radio aid, Cola",
			codes: "EDAA ABAMO    COL EDBB",
		},
		{
			// Five letters, but SkyDemon has it as a reporting point, too.
			why:   "a reporting point of a .fpl",
			files: []string{testFPL(over('C', 0, "DELTA", "INT-VRP"), over('D', 0, "ABAMO", "INT"))},
			want: "DELTA: Reporting point\nABAMO: Waypoint\n(3: Town)\n(4: User waypoint)\n" +
				"COL: Radio aid, Cola",
			codes: "EDAA  ABAMO    EDBB",
		},
		{
			why: "a reporting point that the .gpx has as a fix",
			files: []string{
				testGPX(over('C', 0, "", "DELTA")), testFPL(over('C', 0, "DELTA", "INT-VRP")),
				testGPX(over('C', 0, "", "DELTA")),
			},
			want: "DELTA: Reporting point\n(2: Waypoint)\n(3: Town)\n(4: User waypoint)\n" +
				"COL: Radio aid, Cola",
			codes: plain,
		},
		{
			why:   "a .gfp",
			files: []string{"FPN/RI:F:EDAA,N40000E009000:F:ABAMO,N42000E009001:F:LIMBU,N43000E009000"},
			want: "ABAMO: Waypoint\nLIMBU: Waypoint\n(3: Town)\n(4: User waypoint)\n" +
				"COL: Radio aid, Cola",
			codes: plain,
		},
		{
			why: "the pilot's own waypoints",
			files: []string{testOwn(
				over('C', 0, "Not this", ""), over('E', 0, "Nor this", ""), over('F', 20, "Mill at the dam", ""),
			)},
			want: "(1: Reporting point)\n(2: Waypoint)\n(3: Town)\nMill at the dam: User waypoint\n" +
				"COL: Radio aid, Cola",
			codes: plain,
		},
		{
			why: "a SimBrief plan",
			plan: planOver(
				over('A', 0, "EDAA", route.TypeAerodrome), over('C', 100, "ABAMO", route.TypeUnknown),
				over('D', 0, "4300N00900E", route.TypeUnknown), over('E', 0, "NEUAU", route.TypeUnknown),
				over('F', 0, "MILLX", route.TypeUnknown), over('G', 0, "COL", route.TypeRadioAid),
			),
			want: "ABAMO: Waypoint\n(2: Waypoint)\n(3: Town)\n(4: User waypoint)\n" +
				"COL: Radio aid, Cola",
			codes: "EDAA ABAMO    COL EDBB",
		},
		{
			why: "a SimBrief plan's radio aid and a procedure's fix",
			plan: planOver(
				over('C', 0, "CCC", route.TypeRadioAid), over('D', 0, "DF123", route.TypeUnknown),
			),
			want: "CCC: Reporting point\nDF123: Waypoint\n(3: Town)\n(4: User waypoint)\n" +
				"COL: Radio aid, Cola",
			codes: "EDAA CCC     EDBB",
		},
		{
			why:   "a SimBrief plan's number of a reporting point, which SkyDemon names",
			plan:  planOver(over('C', 0, "VP205", route.TypeUnknown)),
			files: []string{testGPX(over('C', 0, "N2", ""))},
			want: "N2: Reporting point\n(2: Waypoint)\n(3: Town)\n(4: User waypoint)\n" +
				"COL: Radio aid, Cola",
			codes: "EDAA VP205     EDBB",
		},
		{
			// 0.4 NM beside a point is another one, and what SkyDemon has
			// there stands before the plan's.
			why: "a fix beside each",
			plan: planOver(
				over('C', 740, "ABAMO", route.TypeUnknown), over('D', 0, "LIMBU", route.TypeUnknown),
			),
			files: []string{testGPX(over('C', -190, "", "TARGO"), over('D', 0, "ECHO (EDAA)", ""))},
			want: "(1: Reporting point)\nECHO (EDAA): Waypoint\n(3: Town)\n(4: User waypoint)\n" +
				"COL: Radio aid, Cola",
			codes: plain,
		},
		{
			// The .gfp alone would leave it a position.
			why:   "a .gfp and a SimBrief plan that agree",
			plan:  planOver(over('C', 0, "ABAMO", route.TypeUnknown), over('D', 0, "LIMBU", route.TypeUnknown)),
			files: []string{"FPN/RI:F:ABAMO,N42000E009000:F:TARGO,N43000E009000"},
			want: "ABAMO: Waypoint\nTARGO: Waypoint\n(3: Town)\n(4: User waypoint)\n" +
				"COL: Radio aid, Cola",
			codes: "EDAA ABAMO     EDBB",
		},
		{
			why: "the .gpx and the .fpl of a route",
			files: []string{
				testGPX(over('C', 0, "", "ABAMO"), over('G', 0, "Cola VOR", "COL")),
				testFPL(over('C', 0, "ABAMO", "INT"), over('G', 0, "COL", "VOR")),
				"FPN/RI:F:ABAMO,N42001E009000:F:COL,N46000E009000",
			},
			want: "ABAMO: Waypoint\n(2: Waypoint)\n(3: Town)\n(4: User waypoint)\n" +
				"COL: Radio aid, Cola VOR",
			codes: "EDAA ABAMO    COL EDBB",
		},
	} {
		for _, isRouteFirst := range []bool{true, false} {
			p := namedPlanner(t, isRouteFirst, tc.plan, tc.files)

			if got := pointsText(p); got != tc.want {
				t.Errorf("%s:\n%s\nwant\n%s", tc.why, got, tc.want)
			}

			if got := codesText(p); got != tc.codes {
				t.Errorf("%s: to SimBrief %q, want %q", tc.why, got, tc.codes)
			}
		}
	}
}

// namedPlanner has namedRoute open and namedAirports read, that before or after
// the SimBrief plan and the files of names.
func namedPlanner(t *testing.T, isRouteFirst bool, plan *simbrief.Plan, files []string) *Planner {
	t.Helper()

	p := New("dev")

	if isRouteFirst {
		testOpen(t, p, "it", namedRoute())
	}

	if plan != nil {
		p.known.addPlan(plan)
	}

	for _, file := range files {
		got, err := p.open(OpenArg{Name: "names"}, []byte(file))
		if err != nil {
			t.Fatal(err)
		}

		if got.File.Kind != FileNames || got.Names == nil || got.Names.Points == 0 ||
			len(p.listing().Files) != len(p.files) || !isRouteFirst && len(got.Names.Routes) > 0 {
			t.Errorf("%+v, %+v", got, got.Names)
		}
	}

	if !isRouteFirst {
		testOpen(t, p, "it", namedRoute())
	}

	_, err := p.airports(None{}, []byte(namedAirports))
	if err != nil {
		t.Fatal(err)
	}

	return p
}

// An airfield is called as SkyDemon's own file has it, one the places read
// don't have too, and SimBrief gets a code only where the two agree.
func TestNamedAirfields(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		why  string
		from testPoint
		want string
		code string
	}{
		{"none", over('Z', 0, "", ""), "Start EDAA, Alpha, 500 ft", "EDAA"},
		{"the same", over('A', 0, "Alpha Field", "EDAA"), "Start EDAA, Alpha Field, 500 ft", "EDAA"},
		{"another", over('A', 0, "Mill Farm", "EDMF"), "Start EDMF, Mill Farm, 500 ft", ""},
		{"without a code", over('A', 0, "Mill Farm", ""), "Start EDAA, Alpha, 500 ft", "EDAA"},
		{"as a fix", over('A', 0, "", "ABAMO"), "Start EDAA, Alpha, 500 ft", "EDAA"},
	} {
		p := New("dev")
		testOpen(t, p, "it", namedRoute())

		_, err := p.airports(None{}, []byte(namedAirports))
		if err != nil {
			t.Fatal(err)
		}

		if tc.from.Name+tc.from.Sym != "" {
			testNames(t, p, testGPX(tc.from))
		}

		from := p.flights[0].Head.From
		if got := fmt.Sprintf(
			"Start %s, %s, %d ft",
			from.ID,
			from.Name,
			*from.ElevationFt,
		); got != tc.want {
			t.Errorf("%s: %s, want %s", tc.why, got, tc.want)
		}

		if got, _, _ := strings.Cut(codesText(p), " "); got != tc.code {
			t.Errorf("%s: to SimBrief %q, want %q", tc.why, got, tc.code)
		}
	}

	p := New("dev")
	testOpen(t, p, "it", namedRoute())
	testNames(t, p, testGPX(over('A', 0, "Mill Farm", ""), over('B', 0, "Barn", "EDBB")))

	head := p.flights[0].Head
	if head.From.Coded || head.From.Name != "Mill Farm" || head.To.ID != "EDBB" ||
		head.Title != "it" {
		t.Errorf("without the places read: %+v", head)
	}
}

// What SkyDemon's own files have at an airfield or a radio aid is that, also
// where the places read have another one beside it, whose code is then neither
// shown nor sent to SimBrief. Farther from it, it may be another one itself.
func TestNamesBeforePlaces(t *testing.T) {
	t.Parallel()

	const (
		// The airfield 1.8 NM from where the route starts, the radio aid
		// 0.43 NM from the one it goes over.
		beside = "airports\t2026-12-24\nA\tEDAA\tAlpha\t39.97\t9\t500\n" +
			"A\tEDBB\tBravo\t41\t9\t\nV\tCOL\tCola\t46.0072\t9\t\n"
		// No airfield where the route starts.
		without = "airports\t2026-12-24\nA\tEDBB\tBravo\t41\t9\t\nV\tCOL\tCola\t46\t9\t\n"

		start, cola = "EDAA, Alpha, 500 ft", "COL: Radio aid, Cola"
	)

	strip := testGPX(over('A', 0, "Mill Farm", ""))
	coded := testFPL(over('A', 0, "EDMF", "AIRPORT"))
	aid := testFPL(over('G', 0, "NOV", "VOR"))

	for _, tc := range []struct {
		why      string
		airports string
		plan     *simbrief.Plan
		files    []string
		start    string
		aid      string
		codes    string
	}{
		{"none", beside, nil, nil, start, cola, "EDAA      EDBB"},
		{"a strip without a code", beside, nil, []string{strip}, "Mill Farm", cola, "      EDBB"},
		{"its code alone", beside, nil, []string{coded}, "EDMF, ", cola, "      EDBB"},
		{"both", beside, nil, []string{strip, coded}, "EDMF, Mill Farm", cola, "      EDBB"},
		{
			"both, one again", beside, nil,
			[]string{coded, strip, coded, strip},
			"EDMF, Mill Farm", cola, "      EDBB",
		},
		{
			"both, the code of before", beside, nil,
			[]string{coded, strip, testGPX(over('A', 0, "Barn", ""))},
			"Barn", cola, "      EDBB",
		},
		{
			"a radio aid of a .gpx", namedAirports, nil,
			[]string{testGPX(over('G', 0, "Nova VOR", "NOV"))},
			start, "NOV: Radio aid, Nova VOR", "EDAA      EDBB",
		},
		{
			"without its name", namedAirports, nil,
			[]string{testGPX(over('G', 5, "", "NOV"))},
			start, "NOV: Radio aid", "EDAA      EDBB",
		},
		{
			"without its ident", beside, nil,
			[]string{testGPX(over('G', 0, "Nova VOR", "VOR"))},
			start, "Nova VOR: Radio aid", "EDAA      EDBB",
		},
		{
			"with that of the .fpl", beside, nil,
			[]string{testGPX(over('G', 0, "Nova VOR", "VOR")), aid},
			start, "NOV: Radio aid, Nova VOR", "EDAA      EDBB",
		},
		{
			"beside a SimBrief plan's", namedAirports, planOver(over('G', 0, "COL", route.TypeRadioAid)),
			[]string{testGPX(over('G', 0, "Nova VOR", "NOV"))},
			start, "NOV: Radio aid, Nova VOR", "EDAA      EDBB",
		},
		{
			// Rounded to a tenth of a minute.
			"a .gfp", beside, nil,
			[]string{"FPN/RI:F:EDMF,N40000E009000:F:NOV,N46000E009000"},
			start, cola, "EDAA      EDBB",
		},
		{
			"others beside them", namedAirports, nil,
			[]string{testGPX(over('A', 100, "Neu VOR", "NEU"), over('G', 100, "Nova VOR", "NOV"))},
			start, cola, "EDAA      EDBB",
		},
		{
			"the same, a bit off", namedAirports, nil,
			[]string{testGPX(over('A', 100, "Alpha Field", "EDAA"), over('G', 100, "Cola VOR", "COL"))},
			"EDAA, Alpha Field, 500 ft", "COL: Radio aid, Cola VOR", "EDAA     COL EDBB",
		},
		{
			"none of the places read", without, nil,
			[]string{testGPX(over('A', 100, "Mill Farm", "EDMF"))},
			"EDMF, Mill Farm", cola, "      EDBB",
		},
	} {
		for _, isRouteFirst := range []bool{true, false} {
			p := namedPlanner(t, isRouteFirst, tc.plan, tc.files)

			_, err := p.airports(None{}, []byte(tc.airports))
			if err != nil {
				t.Fatal(err)
			}

			from := p.flights[0].Head.From

			got := from.Name
			if from.Coded {
				got = from.ID + ", " + got
			}

			if from.ElevationFt != nil {
				got += fmt.Sprintf(", %d ft", *from.ElevationFt)
			}

			if got != tc.start {
				t.Errorf("%s: from %s, want %s", tc.why, got, tc.start)
			}

			names := strings.Split(pointsText(p), "\n")
			if got := names[len(names)-1]; got != tc.aid {
				t.Errorf("%s: over %s, want %s", tc.why, got, tc.aid)
			}

			if got := codesText(p); got != tc.codes {
				t.Errorf("%s: to SimBrief %q, want %q", tc.why, got, tc.codes)
			}
		}
	}
}

// Within 0.1 NM an airfield may have a radio aid, a reporting point or one of
// the pilot's own waypoints beside it: none gets the name of the other,
// whichever of SkyDemon's files has it, and SimBrief's link keeps both.
func TestNamesOfAnotherKind(t *testing.T) {
	t.Parallel()

	const (
		// A radio aid beside where the route starts, and an airfield beside
		// the one it goes over and beside its other points.
		airports = "airports\t2026-12-24\n" +
			"A\tEDAA\tAlpha\t40\t9\t500\nV\tALF\tAlfa\t40.0009\t9\t\nA\tEDBB\tBravo\t41\t9\t\n" +
			"A\tEDCC\tCee\t42.0009\t9\t\nA\tEDFF\tEff\t45.0009\t9\t\n" +
			"V\tCOL\tCola\t46\t9\t\nA\tEDGG\tGolf\t46.0009\t9\t\n"
		start = "EDAA, Alpha"
		plain = "(1: Reporting point)\n(2: Waypoint)\n(3: Town)\n(4: User waypoint)\nCOL: Radio aid, Cola"
		codes = "EDAA      EDBB"
	)

	for _, tc := range []struct {
		why   string
		plan  *simbrief.Plan
		files []string
		start string
		want  string
		codes string
	}{
		{
			why: "a radio aid's, for the airfield",
			files: []string{
				testFPL(over('A', 100, "ALF", "VOR")), testGPX(over('A', 100, "Alfa", "ALF")),
				testGPX(over('A', 100, "", "ALF")), testGPX(over('A', 100, "ALF", "")),
				"FPN/RI:F:ALF,N40001E009000",
			},
			start: start, want: plain, codes: codes,
		},
		{
			why:   "one's that the places read don't have",
			files: []string{testFPL(over('A', 50, "NEW", "NDB")), testFPL(over('G', 50, "EDGX", "AIRPORT"))},
			start: start, want: plain, codes: codes,
		},
		{
			why: "a reporting point's, for the airfield",
			files: []string{
				testGPX(over('A', 50, "ECHO", "")), testFPL(over('A', 50, "ECHO", "INT-VRP")),
				testFPL(over('A', 50, "DF123", "INT")),
			},
			start: start, want: plain, codes: codes,
		},
		{
			why: "the airfield's, for the radio aid",
			files: []string{
				testGPX(over('G', 100, "Golf Field", "EDGG")), testFPL(over('G', 100, "EDGG", "AIRPORT")),
				"FPN/RI:F:EDGG,N46001E009000",
			},
			start: start, want: plain, codes: codes,
		},
		{
			why: "an airfield's, for the other points",
			files: []string{
				testGPX(over('C', 100, "Cee Field", "EDCC"), over('F', 100, "Eff Field", "EDFF")),
				testFPL(over('D', 100, "EDDX", "AIRPORT")), testOwn(over('F', 0, "Mill", "")),
			},
			start: start,
			want: "(1: Reporting point)\n(2: Waypoint)\n(3: Town)\nMill: User waypoint\n" +
				"COL: Radio aid, Cola",
			codes: codes,
		},
		{
			why:   "a fix's, for the radio aid",
			plan:  planOver(over('G', 80, "ABAMO", route.TypeUnknown)),
			files: []string{testGPX(over('G', 90, "", "LIMBU"))},
			start: start, want: plain, codes: codes,
		},
		{
			// The one that is farther is it.
			why: "of both",
			files: []string{
				testGPX(over('A', 80, "Alpha Field", "EDAA"), over('G', 20, "Golf Field", "EDGG")),
				testFPL(over('A', 20, "ALF", "VOR"), over('G', 80, "COL", "VOR")),
				testGPX(over('G', 80, "Cola VOR", "COL")),
			},
			start: "EDAA, Alpha Field",
			want: "(1: Reporting point)\n(2: Waypoint)\n(3: Town)\n(4: User waypoint)\n" +
				"COL: Radio aid, Cola VOR",
			codes: "EDAA     COL EDBB",
		},
	} {
		files := [][]string{tc.files}
		if tc.want == plain {
			// One would hide what another does.
			files = nil
			for _, file := range tc.files {
				files = append(files, []string{file})
			}
		}

		for _, some := range files {
			for _, isRouteFirst := range []bool{true, false} {
				p := namedPlanner(t, isRouteFirst, tc.plan, some)

				_, err := p.airports(None{}, []byte(airports))
				if err != nil {
					t.Fatal(err)
				}

				if from := p.flights[0].Head.From; from.ID+", "+from.Name != tc.start {
					t.Errorf("%s: from %s, %s, want %s", tc.why, from.ID, from.Name, tc.start)
				}

				if got := pointsText(p); got != tc.want {
					t.Errorf("%s:\n%s\nwant\n%s", tc.why, got, tc.want)
				}

				if got := codesText(p); got != tc.codes {
					t.Errorf("%s: to SimBrief %q, want %q", tc.why, got, tc.codes)
				}
			}
		}
	}
}

// A route that starts at another point beside an airfield is from that one for
// SimBrief, also with the names of its own points.
func TestNamesBesideAirfield(t *testing.T) {
	t.Parallel()

	// 0.4 NM away.
	const airports = "airports\t2026-12-24\nA\tEDCC\tCee\t42.0066\t9\t\n"

	for _, typ := range []string{
		route.TypeRadioAid, route.TypeReporting, route.TypeUserWaypoint, route.TypeUnknown, route.TypeTown,
	} {
		for _, names := range []string{
			"", testFPL(over('C', 0, "HOM", "VOR")), testFPL(over('C', 0, "ECHO", "INT-VRP")),
			testFPL(over('C', 0, "ABAMO", "INT")), testGPX(over('C', 0, "", "ABAMO")),
			testGPX(over('C', 0, "Home", "HOM")), testGPX(over('C', 0, "HOME", "")),
			testGPX(over('C', 0, "The hangar", "")), testOwn(over('C', 0, "HOME", "HOME")),
			"FPN/RI:F:HOM,N42000E009000",
		} {
			p := New("dev")
			testOpen(t, p, "it", bytes.ReplaceAll(testTypedRoute(map[byte]string{'C': typ}, "CDC"),
				[]byte(`StartType="Aerodrome"`), []byte(`StartType="`+typ+`"`)))

			_, err := p.airports(None{}, []byte(airports))
			if err != nil {
				t.Fatal(err)
			}

			if names != "" {
				testNames(t, p, names)
			}

			link, err := p.simbriefLink(SimBriefLinkArg{
				Flight: p.flights[0].Head.ID, Picks: Picks{}, Now: testNow,
			})
			if err != nil {
				t.Fatal(err)
			}

			hasEnds := strings.Contains(link.URL, "orig=EDCC&") &&
				strings.Contains(link.URL, "dest=EDCC&")
			if !hasEnds || slices.Contains(link.Left, LeftAirfields) ||
				p.flights[0].Head.From.ID != "EDCC" {
				t.Errorf("%s, named by %q: %s, left %q", typ, names, link.URL, link.Left)
			}
		}
	}
}

// Another program's GPX may just number the points: it names those that
// nothing else does, whichever file is opened first.
func TestNamesOfAnotherProgram(t *testing.T) {
	t.Parallel()

	others := func(points ...testPoint) string {
		return strings.ReplaceAll(testGPX(points...), "SkyDemon for iPhone", "Another")
	}
	numbered := others(
		over('A', 0, "START", ""),
		over('C', 0, "WP1", ""),
		over('D', 0, "WP2", ""),
		over(
			'E',
			0,
			"WP3",
			"",
		),
		over('F', 0, "WP4", ""),
		over('G', 0, "WP5", ""),
		over('B', 0, "END", ""),
	)

	// Such a program's own waypoints, which may be anything.
	waypoints := strings.NewReplacer(`creator="SkyDemon"`, `creator="Another"`).Replace(testOwn(
		over('A', 0, "WPT1", ""), over('C', 0, "WPT2", ""), over('D', 0, "WPT3", ""),
		over('E', 0, "WPT4", ""), over('F', 2, "WPT5", ""), over('G', 0, "WPT6", ""),
	))

	for _, tc := range []struct {
		why   string
		plan  *simbrief.Plan
		files []string
		title string
		want  string
		codes string
	}{
		{
			why: "alone", files: []string{numbered}, title: "EDAA-EDBB",
			want: "WP1: Reporting point\nWP2: Waypoint\nWP3: Town\nWP4: User waypoint\n" +
				"COL: Radio aid, Cola",
			codes: "EDAA      EDBB",
		},
		{
			why: "beside SkyDemon's own",
			files: []string{numbered, testGPX(
				over('A', 0, "Alpha Field", "EDAA"), over('C', 0, "", "ABAMO"), over('D', 0, "Mast", ""),
				over('F', 60, "Mill", ""), over('B', 0, "Bravo Field", "EDBB"),
			)},
			title: "EDAA-EDBB",
			want: "ABAMO: Waypoint\nMast: Waypoint\nWP3: Town\nMill: User waypoint\n" +
				"COL: Radio aid, Cola",
			codes: "EDAA ABAMO     EDBB",
		},
		{
			why:   "beside a SimBrief plan and the pilot's own waypoints",
			plan:  planOver(over('C', 0, "ABAMO", route.TypeUnknown)),
			files: []string{numbered, testOwn(over('F', 0, "Mill", ""))},
			title: "EDAA-EDBB",
			want: "ABAMO: Waypoint\nWP2: Waypoint\nWP3: Town\nMill: User waypoint\n" +
				"COL: Radio aid, Cola",
			codes: "EDAA ABAMO     EDBB",
		},
		{
			why: "its waypoints alone", files: []string{waypoints}, title: "EDAA-EDBB",
			want: "(1: Reporting point)\n(2: Waypoint)\n(3: Town)\nWPT5: User waypoint\n" +
				"COL: Radio aid, Cola",
			codes: "EDAA      EDBB",
		},
		{
			why: "its waypoints beside the pilot's own", title: "EDAA-EDBB",
			files: []string{waypoints, testOwn(over('F', 10, "Mill at the dam", ""))},
			want: "(1: Reporting point)\n(2: Waypoint)\n(3: Town)\nMill at the dam: User waypoint\n" +
				"COL: Radio aid, Cola",
			codes: "EDAA      EDBB",
		},
		{
			why: "its waypoints beside its route", title: "EDAA-EDBB",
			files: []string{waypoints, others(over('C', 0, "WP1", ""), over('E', 0, "WP3", ""))},
			want: "WP1: Reporting point\n(2: Waypoint)\nWP3: Town\nWPT5: User waypoint\n" +
				"COL: Radio aid, Cola",
			codes: "EDAA      EDBB",
		},
	} {
		for range 2 {
			p := namedPlanner(t, true, tc.plan, tc.files)

			if got := p.flights[0].Head.Title; got != tc.title {
				t.Errorf("%s: called %s, want %s", tc.why, got, tc.title)
			}

			if got := pointsText(p); got != tc.want {
				t.Errorf("%s:\n%s\nwant\n%s", tc.why, got, tc.want)
			}

			if got := codesText(p); got != tc.codes {
				t.Errorf("%s: to SimBrief %q, want %q", tc.why, got, tc.codes)
			}

			slices.Reverse(tc.files)
		}
	}

	// What GeoNames has for a town is asked for all the same.
	p := namedPlanner(t, true, nil, []string{numbered})
	if !p.listing().Towns {
		t.Error("the towns aren't wanted")
	}

	// Where the places read have no airfield it may well have a code.
	p = New("dev")
	testOpen(t, p, "it", testTypedRoute(nil, "AB"))
	testNames(t, p, others(over('A', 0, "EDAA", ""), over('B', 0, "EDBB", "")))

	if head := p.flights[0].Head; !head.From.Coded || head.Title != "EDAA-EDBB" {
		t.Errorf("airfields known nowhere else: %+v", head)
	}
}

// testNames opens a file of names in p.
func testNames(t *testing.T, p *Planner, data string) *Named {
	t.Helper()

	got, err := p.open(OpenArg{Name: "names"}, []byte(data))
	if err != nil {
		t.Fatal(err)
	}

	return got.Names
}

// A file of names says how many it has, and which of the routes open now go
// over its points between their ends, or are direct from one to another.
func TestNamedRoutes(t *testing.T) {
	t.Parallel()

	fix, elsewhere := over('C', 0, "", "ABAMO"), over('Z', 0, "", "LIMBU")
	p := New("dev")

	if got := testNames(t, p, testGPX(fix, elsewhere)); got.Points != 2 || len(got.Routes) > 0 {
		t.Errorf("with nothing open: %+v", *got)
	}

	// Each from and to the same two airfields, one over another one, and one
	// over nothing.
	types := map[byte]string{
		'C': route.TypeUnknown,
		'D': route.TypeUnknown,
		'E': route.TypeTown,
		'F': route.TypeUserWaypoint,
	}
	testOpen(t, p, "first", testTypedRoute(types, "ACDEFB"))
	testOpen(t, p, "second", testTypedRoute(types, "ADB"))
	testOpen(t, p, "third", testTypedRoute(types, "AGB"))
	testOpen(t, p, "direct", testTypedRoute(types, "AB"))
	openAnswer(t, p)

	// The example's plan, by its radio aid.
	ofPlan := &p.files[4].Routes[0].Route.Points[1]

	for _, tc := range []struct {
		why, data string
		points    int
		want      []string
	}{
		{"opened again", testGPX(fix, elsewhere), 2, []string{"first"}},
		{"of the same points, which says less", testFPL(over('C', 0, "ABAMO", "INT")), 1, []string{"first"}},
		{"of two routes", testGPX(over('D', 0, "Mast", "")), 1, []string{"first", "second"}},
		{"of others", testGPX(elsewhere), 1, nil},
		{
			"of others from the same airfield, to the same and over it",
			testGPX(over('A', 0, "Alpha", "EDAA"), over('G', 0, "Golf", "EDGG"), over('B', 0, "Bravo", "EDBB")),
			3,
			[]string{"third", "direct"},
		},
		{
			"of others from the same airfield",
			testGPX(over('A', 0, "Alpha", "EDAA"), over('H', 0, "Hotel", "EDHH")), 2, nil,
		},
		{
			"without a name for its point",
			testGPX(over('A', 0, "Alpha", "EDAA"), over('D', 0, "", "")),
			1,
			[]string{"first", "second"},
		},
		{"for a point it can't name", testGPX(over('E', 0, "", "NEUAU")), 1, []string{"first"}},
		{"of the pilot's own", testOwn(over('F', 0, "Mill", ""), elsewhere), 2, []string{"first"}},
		{
			"of another program",
			`<gpx creator="Another"><rte><rtept lat="43" lon="9"><name>D</name></rtept></rte></gpx>`,
			1,
			[]string{"first", "second"},
		},
		{"of a SimBrief plan's", testGPX(testPoint{ofPlan.Lat, ofPlan.Lon, "Beacon", ""}), 1, []string{""}},
	} {
		got := testNames(t, p, tc.data)

		var routes []string

		for _, f := range p.files {
			for _, r := range f.Routes {
				if slices.Contains(got.Routes, r.Head.ID) {
					routes = append(routes, f.Head.Name)
				}
			}
		}

		if got.Points != tc.points || !slices.Equal(routes, tc.want) ||
			len(got.Routes) != len(routes) {
			t.Errorf(
				"%s: %d points, of %q, want %d of %q",
				tc.why,
				got.Points,
				routes,
				tc.points,
				tc.want,
			)
		}
	}
}

// Where SkyDemon's .gpx has no name for a point either, the page doesn't ask
// for one any more, also on another day, until a file has it.
func TestNameless(t *testing.T) {
	t.Parallel()

	p := New("dev")
	testOpen(t, p, "it", testTypedRoute(map[byte]string{
		'C': route.TypeUnknown,
		'D': route.TypeUnknown,
		'E': route.TypeTown,
		'F': route.TypeUserWaypoint,
	}, "ACDEFB"))

	check := func(why string, p *Planner, want ...bool) {
		t.Helper()

		plan, err := p.plan(FlightArg{Flight: p.flights[0].Head.ID, Picks: Picks{}, Now: testNow})
		if err != nil {
			t.Fatal(err)
		}

		got := make([]bool, 0, len(want))
		for _, point := range plan.Points[1 : len(plan.Points)-1] {
			got = append(got, point.Nameless)
		}

		if !slices.Equal(got, want) {
			t.Errorf("%s: %t, want %t", why, got, want)
		}
	}

	// Garmin's file has none of the pilot's own, but the .gpx may.
	testNames(t, p, testFPL(over('C', 0, "ABAMO", "INT"), over('F', 0, "USR01", "USER WAYPOINT")))
	check("the .fpl", p, false, false, false, false)

	// Not the number of a point, nor what may be made up for a town.
	all := testGPX(over('A', 0, "Alpha", "EDAA"), over('C', 0, "", ""), over('D', 0, "", ""),
		over('E', 0, "", "NEUAU"), over('F', 0, "3", ""))
	if got := testNames(t, p, all); got.Points != 2 {
		t.Errorf("%d points named", got.Points)
	}

	check("the .gpx", p, false, true, true, true)

	kept, err := p.names(None{})
	if err != nil {
		t.Fatal(err)
	}

	_, err = p.remember(kept)
	if err != nil {
		t.Fatal(err)
	}

	check("on another day", p, false, true, true, true)

	testNames(t, p, testGPX(over('D', 0, "Mast", ""), over('C', 0, "", "")))
	check("once it has a name", p, false, false, true, true)

	if got := pointsText(p); !strings.HasPrefix(got, "ABAMO: Waypoint\nMast: Waypoint\n") {
		t.Errorf("called\n%s", got)
	}
}

// What a planner knows of names another one takes over, as the page does over
// a reload, and with none it is as new.
func TestRemember(t *testing.T) {
	t.Parallel()

	p := New("dev")
	testNames(t, p, testGPX(over('C', 0, "", "ABAMO"), over('A', 0, "Alpha Field", "EDAA")))
	testNames(t, p, testOwn(over('F', 0, "Mill at the dam", "MILL")))
	openAnswer(t, p)

	kept, err := p.names(None{})
	if err != nil {
		t.Fatal(err)
	}

	from := make([]NameFrom, 0, len(kept.Names))
	for _, one := range kept.Names {
		from = append(from, one.From)
	}

	if want := []NameFrom{NameGPX, NameGPX, NameSimBrief, NameOwn}; !slices.Equal(from, want) {
		t.Errorf("kept of %q, want %q", from, want)
	}

	other := New("dev")
	testOpen(t, other, "it", namedRoute())

	// Of a store that something else wrote into.
	broken := Names{Names: append(slices.Clone(kept.Names),
		NamedPoint{Lat: 400, Lon: 9, Ident: "ABAMO", From: NameGPX},
		NamedPoint{Lat: 43, Lon: 9, Ident: "ABAMO", From: "another"})}

	list, err := other.remember(broken)
	if err != nil || namesText(other.known) != namesText(p.known) {
		t.Errorf("%v, taken over\n%swant\n%s", err, namesText(other.known), namesText(p.known))
	}

	if got := pointsText(
		other,
	); !strings.HasPrefix(got, "ABAMO: Waypoint\n") ||
		len(list.Flights) != 1 {
		t.Errorf("not named by them:\n%s", got)
	}

	_, err = other.remember(Names{Names: nil})
	if got := pointsText(
		other,
	); err != nil || strings.Contains(got, "ABAMO") ||
		other.known.len() != 0 {
		t.Errorf("%v, still named:\n%s", err, got)
	}
}

// The file for SkyDemon is the same with names as without, as opened and as
// picked.
func TestNamesStayOut(t *testing.T) {
	t.Parallel()

	files := func(names ...string) [][]byte {
		p := openedPlanner(t, opening{Name: exampleFile, With: nil})
		for _, one := range names {
			testNames(t, p, one)
		}

		all := []Picks{{}, {Altitude: "6500"}}
		out := make([][]byte, 0, len(all))

		for _, picks := range all {
			_, data, err := p.skydemon(FlightArg{
				Flight: p.flights[0].Head.ID, Picks: picks, Now: exampleNow().UnixMilli(),
			})
			if err != nil {
				t.Fatal(err)
			}

			out = append(out, data)
		}

		return out
	}

	named := testGPX(testPoint{50.45089, 7.80507, "Siegerland", "ABC"})
	if !slices.EqualFunc(files(), files(named), bytes.Equal) {
		t.Error("the file isn't the same with names")
	}
}

// A route's points without a name say which town they are near, once these are
// read for another's sake.
func TestNear(t *testing.T) {
	t.Parallel()

	p := New("dev")
	testOpen(t, p, "it", testTypedRoute(map[byte]string{
		'C': route.TypeUnknown, 'D': route.TypeUnknown, 'E': route.TypeTown, 'F': route.TypeUnknown,
	}, "ACDEFB"))
	testNames(t, p, testGPX(over('F', 0, "", "ABAMO")))

	near := func() []string {
		plan, err := p.plan(FlightArg{Flight: p.flights[0].Head.ID, Picks: Picks{}, Now: testNow})
		if err != nil {
			t.Fatal(err)
		}

		out := make([]string, 0, len(plan.Points))
		for _, point := range plan.Points {
			out = append(out, point.Near)
		}

		return out
	}

	if got, want := near(), []string{"", "", "", "", "", ""}; !slices.Equal(got, want) {
		t.Errorf("before: %q, want %q", got, want)
	}

	_, err := p.towns(None{}, testTowns(t))
	if err != nil {
		t.Fatal(err)
	}

	if got, want := near(), []string{
		"",
		"",
		"Mühlwiese an der Probe",
		"",
		"",
		"",
	}; !slices.Equal(
		got,
		want,
	) {
		t.Errorf("after: %q, want %q", got, want)
	}
}

// Towns aren't asked for where SkyDemon's own files name each.
func TestTownsNamed(t *testing.T) {
	t.Parallel()

	p := New("dev")
	testOpen(t, p, "it", namedRoute())

	if !p.listing().Towns {
		t.Error("not wanted without a name")
	}

	testNames(t, p, testGPX(over('E', 0, "Neuau", "")))

	if p.listing().Towns {
		t.Error("wanted for a town that has its name")
	}
}

// A route is told from another by a name as by a code, but not by a position.
func TestNamesVia(t *testing.T) {
	t.Parallel()

	p := New("dev")
	types := map[byte]string{'C': route.TypeUnknown, 'F': route.TypeUserWaypoint}
	testOpen(t, p, "a", testTypedRoute(types, "ACB"))
	testOpen(t, p, "b", testTypedRoute(types, "AFB"))
	testNames(t, p, testGPX(over('C', 0, "", "ABAMO"), over('F', 0, "Mill at the dam", "")))

	for i, want := range []string{"ABAMO", "Mill at the dam"} {
		if via := p.flights[0].Head.Routes[i].Via; via == nil || *via != want {
			t.Errorf("route %d isn't via %s", i+1, want)
		}
	}

	for id, want := range map[string]bool{
		"5030N00830E": false, "H5030": false, "ABAMO": true, "DF123": true, "Mill at the dam": true, "E2": true,
	} {
		if one := (&pointName{ID: id, Coded: true, Kind: PointWaypoint, Name: ""}); one.tells() != want {
			t.Errorf("%s tells: %t", id, !want)
		}
	}
}

// SkyDemon's rules of a route are the ones it says.
func TestRules(t *testing.T) {
	t.Parallel()

	attribute := regexp.MustCompile(`Rules="[^"]*"`)

	for rules, want := range map[string]Rules{
		"Vfr": RulesVFR, "Ifr": RulesIFR, "Mixed": RulesMixed, "mixed": RulesMixed, "": RulesIFR,
	} {
		p := New("dev")
		testOpen(t, p, "it", []byte(attribute.ReplaceAllLiteralString(
			testRoute("", -1, "AB", "AC"), `Rules="`+rules+`"`)))

		for i, f := range p.flights {
			if got := f.Head.Routes[0].Rules; got != want {
				t.Errorf("%q, route %d: %q, want %q", rules, i+1, got, want)
			}
		}
	}
}

// reportingPoints are places with reporting points at, or near, each point of
// namedRoute's.
const reportingPoints = "airports\t2026-12-24\nA\tEDAA\tAlpha\t40\t9\t500\n" +
	"A\tEDBB\tBravo\t41\t9\t\nR\tN1\t\t42.0020\t9.0000\t\tEDAA EDBB\n" +
	"R\tABAMO\t\t43.0000\t9.0000\t\nR\tE\t\t44.0000\t9.0000\t\tEDAA\n" +
	"R\tS\t\t45.0000\t9.0000\t\tEDAA\nV\tCOL\tCola\t46\t9\t\n" +
	"R\tW\t\t46.0000\t9.0000\t\n"

// openAIP's reporting points, in the file of places, name SkyDemon's without
// its .gpx, also those it has as Unknown, each with the airfields it is for;
// another kind, and one farther off than SkyDemon's own are, they don't. None
// goes to SimBrief, and the .gpx stays ahead of them.
func TestNamesOfReportingPoints(t *testing.T) {
	t.Parallel()

	const points = reportingPoints

	const rest = "(3: Town)\n(4: User waypoint)\nCOL: Radio aid, Cola"

	for _, tc := range []struct{ why, places, gpx, want string }{
		{"alone", points, "", "N1: Reporting point, EDAA EDBB\nABAMO: Reporting point\n" + rest},
		{
			"0.24 NM off", strings.Replace(points, "42.0020", "42.0040", 1), "",
			"(1: Reporting point)\nABAMO: Reporting point\n" + rest,
		},
		{
			"190 m off a waypoint", strings.Replace(points, "43.0000", "43.0017", 1), "",
			"N1: Reporting point, EDAA EDBB\n(2: Waypoint)\n" + rest,
		},
		{
			"SkyDemon's name, which is the code", points, testGPX(over('C', 0, "", "N1")),
			"N1: Reporting point, EDAA EDBB\nABAMO: Reporting point\n" + rest,
		},
		{
			"SkyDemon's of another", points, testGPX(over('C', 0, "", "N2")),
			"N2: Reporting point\nABAMO: Reporting point\n" + rest,
		},
	} {
		p := New("dev")
		testOpen(t, p, "it", namedRoute())

		if tc.gpx != "" {
			_, err := p.open(OpenArg{Name: "names"}, []byte(tc.gpx))
			if err != nil {
				t.Fatal(err)
			}
		}

		_, err := p.airports(None{}, []byte(tc.places))
		if err != nil {
			t.Fatal(err)
		}

		if got := pointsText(p); got != tc.want {
			t.Errorf("%s:\n%s\nwant\n%s", tc.why, got, tc.want)
		}

		if got := codesText(p); got != "EDAA      EDBB" {
			t.Errorf("%s: to SimBrief %q", tc.why, got)
		}

		if p.places.Example {
			t.Errorf("%s: taken for the example's", tc.why)
		}
	}
}

// A fix of a SimBrief plan beside a reporting point isn't for its airfields,
// but is where they have one name.
func TestNamesOfPlanBesideReportingPoint(t *testing.T) {
	t.Parallel()

	p := New("dev")

	plan, err := os.ReadFile("../simbrief/testdata/ofp-ifr.json")
	if err != nil {
		t.Fatal(err)
	}

	_, err = p.simbriefAnswer(SimBriefAnswerArg{Status: http200}, plan)
	if err != nil {
		t.Fatal(err)
	}

	way := p.files[0].Routes[0].way()
	line := func(i int, code string) string {
		return fmt.Sprintf("R\t%s\t\t%.4f\t%.4f\t\tEDAA\n", code, way[i].Lat, way[i].Lon)
	}

	first, second := line(1, "OTHER"), line(2, way[2].Ident)
	if way[1].Lat > way[2].Lat {
		first, second = second, first
	}

	_, err = p.airports(None{}, []byte("airports\t2026-12-24\n"+first+second))
	if err != nil {
		t.Fatal(err)
	}

	names := p.pointsOf(p.files[0].Routes[0])
	if names[1].ID != way[1].Ident || names[1].Name != "" ||
		names[2].ID != way[2].Ident || names[2].Name != "EDAA" {
		t.Errorf("%+v, %+v", names[1], names[2])
	}
}
