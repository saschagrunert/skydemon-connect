package webplan

import (
	"cmp"
	"os"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// pastePlanner has the example's airports, a few made-up ones more, and the
// example's two aircraft.
func pastePlanner(tb testing.TB) *Planner {
	tb.Helper()

	p := quickPlanner(tb)

	data, err := os.ReadFile(exampleDir + "airports.txt")
	if err != nil {
		tb.Fatal(err)
	}

	lines := append(strings.Split(strings.TrimSpace(string(data)), "\n"),
		// As an airway, and of a code that is elsewhere, too.
		"A\tZ850\tNowhere\t50.40000\t8.02000\t900\t",
		"V\tSGB\tElsewhere\t51.45089\t7.80507\t\t",
		"V\tSGB\tFar away\t-33.00000\t18.00000\t\t",
		// A radio aid in service, and waypoints of instrument flight.
		"N\tQQV\tServed\t50.50000\t7.50000\t\t",
		"I\tQQQQA\t\t50.3000\t7.9000\t\t",
		"I\tQQQQB\t\t50.1000\t8.3000\t\t",
		"R\tE1\tECHO ONE\t50.60000\t7.60000\t\tEDKM",
		// Each airfield has an E, and one has one that is called as an airway.
		"R\tE\t\t50.76000\t7.30000\t\tEDKB",
		"R\tE\t\t50.45500\t7.81000\t\tEDXX",
		"R\tE\t\t49.98000\t8.76000\t\tEDFE EDFH",
		"R\tL9\t\t50.50000\t8.00000\t\tEDXX",
		"R\tT1\t\t50.49000\t8.00000\t\t",
		// One without airfields, nearer than that of an airfield in the text.
		"R\tE\t\t50.44000\t7.81000\t\t",
		"A\tEDKM\tSankt Märgen (Süd)\t50.60000\t7.80000\t197\t",
		"H\tEDXH\tSiegen Hospital\t50.45000\t8.02000\t900\t",
		"A\tEDXH\tNot so near\t50.20000\t8.22000\t900\t",
	)
	// From south to north, as the file is.
	slices.SortStableFunc(lines[1:], func(a, b string) int {
		return cmp.Compare(latOf(tb, a), latOf(tb, b))
	})

	_, err = p.airports(None{}, []byte(strings.Join(lines, "\n")+"\n"))
	if err != nil {
		tb.Fatal(err)
	}

	return p
}

func latOf(tb testing.TB, line string) float64 {
	tb.Helper()

	lat, err := strconv.ParseFloat(strings.Split(line, "\t")[3], 64)
	if err != nil {
		tb.Fatal(err)
	}

	return lat
}

func TestRouteText(t *testing.T) {
	t.Parallel()

	p := pastePlanner(t)

	for text, want := range map[string]string{
		// As Navigraph Charts has it, as its own text, and as a flight plan.
		"EDKB SGB EDFE":                           "EDKB SGB EDFE",
		"EDKB DCT 503338N0071029E DCT EDFE":       "EDKB 503338N0071029E EDFE",
		"EDKB/29 SGB EDFE/08":                     "EDKB SGB EDFE",
		" edkb  dct\n5033N00710E\tedfe. ":         "EDKB 5033N00710E EDFE",
		"EDKB-SGB-EDFE":                           "EDKB SGB EDFE",
		"EDKB → SGB → EDFE":                       "EDKB SGB EDFE",
		"EDKB 50.5605, 7.1747 EDFE":               "EDKB 50.5605 7.1747 EDFE",
		"EDKB N503338.00 E0071029.00 EDFE":        "EDKB N503338.00 E0071029.00 EDFE",
		"N0110A045 EDKB SGB EDFE":                 "EDKB SGB 4500 EDFE 4500",
		"EDKB N0110VFR SGB/N0110F065 EDFE":        "EDKB SGB 6500FL EDFE 6500FL",
		"EDKB N0110A035 SGB/N0110F065 KOBLN EDFE": "EDKB SGB 3500 KOBLN 6500FL EDFE 6500FL",
		"EDKB K0200S0150 SGB EDFE":                "EDKB SGB EDFE",
		"(FPL-DEXXX-VG\n-DA40/L-SDGLOVY/S\n-EDKB1225\n" +
			"-N0108VFR DCT SGB DCT\n-EDFE0041 EDFM\n-DOF/270101 RMK/NONE)": "EDKB SGB EDFE",

		// By names, also of several words, and a reporting point like an airway.
		"EDKB Sankt Märgen Süd EDFE": "EDKB EDKM EDFE",
		"EDKB ECHO ONE EDFE":         "EDKB E1 EDFE",
		// That of an airfield in the text, whether at its start or its end.
		"EDKB E1 EDKM EDFE":                "EDKB E1 EDKM EDFE",
		"EDKB E1 L9 EDFE":                  "EDKB EDFE; not E1, L9",
		"EDKB T1 EDFE":                     "EDKB EDFE; not T1",
		"EDKB E1 EDKM/N0110A045 EDFE":      "EDKB E1 4500 EDKM 4500 EDFE 4500",
		"EDKB E SGB EDFE":                  "EDKB E SGB EDFE",
		"EDKB/29 SGB E EDFE":               "EDKB SGB E EDFE",
		"SGB E 1 - EDFE":                   "SGB E EDFE; not 1",
		"Bonn-Hangelar SGB Frankfurt Main": "EDKB SGB EDDF",
		"EDKB EDXH EDFE":                   "EDKB EDXH EDFE",

		// What it doesn't know it says, each once.
		"EDKB KUMIK7F KUMIK Z850 SGB Z850 KUMIK EDFE": "EDKB SGB EDFE; not KUMIK7F, KUMIK, Z850",
		"EDKB KUMIK/N0110F065 SGB EDFE":               "EDKB SGB 6500FL EDFE 6500FL; not KUMIK",
		"EDKB SGB-KUMIK SGB-X EDFE-Z":                 "EDKB SGB EDFE; not KUMIK, X, Z; not whole",
		"EDXX SGB EDFE":                               "SGB EDFE; not EDXX; not whole",
		"EDKB SGB EDXX":                               "EDKB SGB; not EDXX; not whole",
		"EDKB SGB/X EDFE":                             "EDKB EDFE; not SGB/X",
		"EDKB 999999N0071029E EDFE":                   "EDKB EDFE; not 999999N0071029E",
		"EDKB":                                        "EDKB",
		"EDKB EDKB/29 EDFE":                           "EDKB EDFE",
		"EDKB SGB EDKB":                               "EDKB SGB EDKB",
		"N0110A045 QQQQ EDFE":                         "EDFE; not QQQQ; not whole",
		"EDKB QQQQ N0110A045":                         "EDKB; not QQQQ; not whole",
		"DCT":                                         "; not whole",
		"":                                            "; not whole",
	} {
		got, err := p.routeText(RouteTextArg{Text: text})
		if err != nil {
			t.Fatal(err)
		}

		if said := saidText(&got); said != want {
			t.Errorf("%q: %q, not %q", text, said, want)
		}
	}
}

// saidText is what a text says, in words.
func saidText(got *RouteText) string {
	var all []string

	for i := range got.Points {
		one := &got.Points[i]

		all = append(all, one.ID)
		if one.LevelFt > 0 {
			all = append(all, strconv.Itoa(one.LevelFt))
		}

		if one.FlightLevel {
			all[len(all)-1] += "FL"
		}
	}

	said := strings.Join(all, " ")
	if len(got.Unknown) > 0 {
		said += "; not " + strings.Join(got.Unknown, ", ")
	}

	if !got.Whole {
		said += "; not whole"
	}

	return said
}

// Of two with one code it is the one near the way, and nearer before.
func TestRouteTextNearest(t *testing.T) {
	t.Parallel()

	p := pastePlanner(t)

	got, err := p.routeText(RouteTextArg{Text: "EDKB SGB EDXH EDFE"})
	if err != nil {
		t.Fatal(err)
	}

	sgb, field := got.Points[1], got.Points[2]
	if position.DistanceM(sgb.Lat, sgb.Lon, 50.45089, 7.80507) > 10 || sgb.NM != 31 ||
		field.Name != "Not so near" || got.NM < 73.8 || got.NM > 90 {
		t.Errorf("%+v, %+v, %v NM", sgb, field, got.NM)
	}
}

// The waypoints of instrument flight are those of files opened, now or before.
func TestRouteTextOfFiles(t *testing.T) {
	t.Parallel()

	p := pastePlanner(t)

	_, err := p.remember(Names{Names: []NamedPoint{{
		Lat: 50.3, Lon: 7.9, Ident: "QQQQQ", Name: "", Kind: "", From: NameGPX, Fix: true,
	}}})
	if err != nil {
		t.Fatal(err)
	}

	for text, want := range map[string]string{
		"EDKB DCT QQQQQ DCT EDFE": "EDKB QQQQQ EDFE",
		"EDKB DCT SGB DCT QQQQQ":  "EDKB SGB QQQQQ",
	} {
		got, err := p.routeText(RouteTextArg{Text: text})
		if err != nil {
			t.Fatal(err)
		}

		if said := saidText(&got); said != want {
			t.Errorf("%q: %q, not %q", text, said, want)
		}
	}
}

// Radio aids in service and waypoints of instrument flight go to Navigraph Charts
// by their names, as they came.
func TestPasteOfFixes(t *testing.T) {
	t.Parallel()

	const text = "EDKB DCT QQV DCT QQQQA DCT EDKM DCT QQQQB"

	p := pastePlanner(t)

	made, data, err := p.paste(PasteArg{Text: text, Aircraft: p.listing().Aircraft[0].ID})
	if err != nil {
		t.Fatal(err)
	}

	_, err = p.open(OpenArg{Name: made.Name}, data)
	if err != nil {
		t.Fatal(err)
	}

	flights := p.listing().Flights

	got, err := p.chartsRoute(GroundArg{Flight: flights[len(flights)-1].ID, Picks: Picks{}})
	if err != nil || routeIn(t, got.URL) != text || !got.Coded {
		t.Errorf("%+v, %v", got, err)
	}

	// The map names the waypoint at its end, too.
	drawn, err := p.mapOf(MapArg{Flight: flights[len(flights)-1].ID, Aspect: 1})
	if err != nil || drawn.Fields[1].ID != "QQQQB" || !drawn.Fields[1].Coded {
		t.Errorf("%+v, %v", drawn.Fields, err)
	}
}

// A point is a waypoint of instrument flight only right at it, also one that
// SkyDemon has as a reporting point.
func TestPlacesFix(t *testing.T) {
	t.Parallel()

	p := pastePlanner(t)

	for name, tc := range map[string]struct {
		lat  float64
		kind PointKind
		want PointKind
		id   string
	}{
		"at it":              {50.3005, PointWaypoint, PointWaypoint, "QQQQA"},
		"a reporting point":  {50.3005, PointReportingPoint, PointWaypoint, "QQQQA"},
		"beside it":          {50.302, PointWaypoint, PointWaypoint, ""},
		"a town right there": {50.3005, PointTown, PointTown, ""},
	} {
		got := p.pointOf(filePoint(tc.lat, 7.9, tc.kind))
		if got.ID != tc.id || got.Kind != tc.want {
			t.Errorf("%s: %+v", name, got)
		}
	}
}

// Of the many E it is the one for an airfield of the text, and not back from there.
func TestRouteTextReporting(t *testing.T) {
	t.Parallel()

	p := pastePlanner(t)

	for text, want := range map[string]string{
		"EDKB E SGB EDFE":    "EDKB",
		"EDKB/29 SGB E EDFE": "EDFE EDFH",
		"SGB E EDXH":         "",
	} {
		got, err := p.routeText(RouteTextArg{Text: text})
		if err != nil {
			t.Fatal(err)
		}

		i := slices.IndexFunc(got.Points, func(one RoutePoint) bool { return one.ID == "E" })
		if i < 0 || got.Points[i].Name != want || got.Points[i].Kind != PointReportingPoint {
			t.Errorf("%s: %+v", text, got.Points)
		}
	}
}

// A pasted route is a flight as a quick one is, by all its points.
func TestPaste(t *testing.T) {
	t.Parallel()

	p := pastePlanner(t)
	craft := p.listing().Aircraft[0].ID

	for _, tc := range []struct {
		text, name string
		levels     []int
		note       string
	}{
		{
			"EDKB DCT 503338N0071029E DCT KUMIK SGB EDFE", "EDKB-EDFE pasted.flightplan",
			[]int{3500, 3500, 3500},
			"Text route: check its airspace.",
		},
		{
			"EDKB N0110A045 SGB/N0110A055 EDFE", "EDKB-EDFE pasted.flightplan",
			[]int{4500, 5500},
			"Text route: check its airspace.",
		},
		{
			"EDKB DCT EDFE", "EDKB-EDFE direct.flightplan",
			[]int{3500},
			"Direct line: not planned around airspace.",
		},
		{
			// Each leg by its direction.
			"EDFE SGB EDFE", "EDFE-EDFE pasted.flightplan",
			[]int{2500, 3500},
			"Text route: check its airspace.",
		},
	} {
		made, data, err := p.paste(PasteArg{Text: tc.text, Aircraft: craft})
		if err != nil {
			t.Fatal(tc.text, err)
		}

		other := pastePlanner(t)
		testOpen(t, other, made.Name, data)
		plan := planOf(t, other, 0, Picks{})

		if made.Name != tc.name || !slices.Equal(plan.Flown.Levels, tc.levels) ||
			plan.Notes[0].Text != tc.note || plan.Fuel.From != FuelFromUsual {
			t.Errorf("%s: %+v, %v, %+v", tc.text, made, plan.Flown.Levels, plan.Notes)
		}

		// SkyDemon gets it by the same name, without the page's mark, and who it
		// is sent to with it.
		flight := other.flights[0].Head.ID

		got, out, err := other.skydemon(FlightArg{Flight: flight, Picks: Picks{}})
		if err != nil || got.Name != tc.name || strings.Contains(string(out), "SkyDemonConnect") {
			t.Errorf("%s: %+v, %v", tc.text, got, err)
		}
	}

	for _, text := range []string{
		"", "EDKB", "EDXX SGB EDFE", "EDKB EDKB/29", "EDKB 504606N0070946E",
	} {
		_, _, err := p.paste(PasteArg{Text: text, Aircraft: craft})
		if problemOf(err).Code != ProblemBadCall {
			t.Errorf("%q: %v", text, err)
		}
	}
}

// Its way back and a change of it are marked too.
func TestPasteOn(t *testing.T) {
	t.Parallel()

	p := pastePlanner(t)

	made, data, err := p.paste(PasteArg{
		Text: "EDKB SGB EDFE", Aircraft: p.listing().Aircraft[0].ID,
	})
	if err != nil {
		t.Fatal(err)
	}

	testOpen(t, p, made.Name, data)

	back := addBack(t, p, 0, Picks{})
	if r := back.Head.Routes[0]; !r.Pasted || !r.WayBack ||
		back.Routes[0].File.Head.Name != "EDFE-EDKB pasted.flightplan" {
		t.Errorf("%+v", back.Head)
	}
}

// Each leg of a pasted route without altitudes is at the one that the ground
// near it asks for: up before it and down behind it.
func TestPasteLevels(t *testing.T) {
	t.Parallel()

	const (
		text  = "EDKB 5043N00718E 5030N00748E 5010N00818E EDFE"
		hills = 4600
	)

	p := pastePlanner(t)
	craft := p.listing().Aircraft[0].ID

	levelsOf := func(text string) ([]int, []bool) {
		t.Helper()

		made, data, err := p.paste(PasteArg{Text: text, Aircraft: craft})
		if err != nil {
			t.Fatal(err)
		}

		points := testOpen(t, p, made.Name, data).Parsed[0].Points[1:]
		levels, atEnd := make([]int, len(points)), make([]bool, len(points))

		for i := range points {
			levels[i], atEnd[i] = points[i].LevelFt, points[i].LevelAtEnd
		}

		return levels, atEnd
	}

	if got, _ := levelsOf(text); !slices.Equal(got, []int{3500, 3500, 3500, 3500}) {
		t.Errorf("without the ground %v", got)
	}

	_, err := p.readTerrain(None{}, testTerrain(t, onSecond(hills)))
	if err != nil {
		t.Fatal(err)
	}

	got, atEnd := levelsOf(text)
	if !slices.Equal(got, []int{3500, 7500, 3500, 3500}) ||
		!slices.Equal(atEnd, []bool{false, false, true, false}) {
		t.Errorf("%v, %v", got, atEnd)
	}

	// Nowhere lower than what the plan says of each leg.
	plan := planOf(t, p, 0, Picks{})
	for i := range plan.Points[1:] {
		if leg := plan.Points[i+1].Leg; leg.LeastFt == nil || leg.LevelFt < *leg.LeastFt {
			t.Errorf("leg %d: %+v", i+1, leg)
		}
	}

	if plan.Terrain.Tightest.Above < clearFt {
		t.Errorf("%+v", plan.Terrain.Tightest)
	}

	// Its own altitude stays, whatever the ground is.
	if got, _ := levelsOf("N0110A045 " + text); !slices.Equal(got, []int{4500, 4500, 4500, 4500}) {
		t.Errorf("its own %v", got)
	}
}
