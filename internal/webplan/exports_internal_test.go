package webplan

import (
	"fmt"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/userwaypoints"
)

// testPoint is a point of a made-up export: the texts of a .gpx's name and
// sym, or of an .fpl's identifier and type.
type testPoint struct {
	Lat, Lon float64
	Name     string
	Sym      string
}

// testXML is a file of the points, each by the format of its name, its sym, its
// latitude and its longitude, between a head and a foot.
func testXML(head, format, foot string, points []testPoint) string {
	b := strings.Builder{}
	b.WriteString(`<?xml version="1.0" encoding="utf-8"?>` + "\n" + head)

	for _, p := range points {
		fmt.Fprintf(&b, format, p.Name, p.Sym, p.Lat, p.Lon)
	}

	return b.String() + foot
}

// testGPX is a .gpx as SkyDemon for iPhone writes one, of a route over the
// points.
func testGPX(points ...testPoint) string {
	text := testXML(`<gpx xmlns:skd="http://www.skydemon.aero/gpxextensions" version="1.1" `+
		`creator="SkyDemon for iPhone" xmlns="http://www.topografix.com/GPX/1/1">`+
		`<rte><name>Aaa - Bbb</name><number>1</number>`,
		`<rtept lat="%[3]f" lon="%[4]f"><ele>313.0000</ele><name>%[1]s</name><sym>%[2]s</sym>`+
			`<extensions><skd:level type="A" value="5000" /></extensions></rtept>`,
		`</rte></gpx>`, points)

	return charset.UTF8BOM + strings.ReplaceAll(text, "<name></name>", "<name />")
}

// testFPL is an .fpl as SkyDemon for iPhone writes one, each point's type in
// the place of its sym.
func testFPL(points ...testPoint) string {
	return testXML(
		`<flight-plan xmlns="http://www8.garmin.com/xmlschemas/FlightPlan/v1"><waypoint-table>`,
		`<waypoint><identifier>%s</identifier><type>%s</type><country-code>XA</country-code>`+
			`<lat>%f</lat><lon>%f</lon><comment /></waypoint>`,
		`</waypoint-table><route><route-name>AAA/BBB</route-name></route></flight-plan>`, points)
}

// testOwn is a file of user waypoints as SkyDemon writes one.
func testOwn(points ...testPoint) string {
	return testXML(
		`<gpx version="1.1" creator="SkyDemon" xmlns="http://www.topografix.com/GPX/1/1">`,
		`<wpt lat="%.8[3]f" lon="%.8[4]f"><name>%[1]s</name><sym>YellowDot</sym>`+
			`<extensions><identifier>%[2]s</identifier><category /></extensions></wpt>`,
		`</gpx>`, points)
}

// namesText are the names as text, a line each.
func namesText(known *knownNames) string {
	b := strings.Builder{}

	for _, p := range known.Points {
		fmt.Fprintf(&b, "%.6f %.6f %q %q %s", p.Lat, p.Lon, p.Ident, p.Name, p.From)

		if p.Kind != "" && !p.Fix {
			b.WriteString(", " + string(p.Kind))
		}

		if p.Fix {
			b.WriteString(" fix")
		}

		b.WriteString("\n")
	}

	for _, p := range known.Own {
		fmt.Fprintf(&b, "%.6f %.6f %q %q own\n", p.Lat, p.Lon, p.Identifier, p.Name)
	}

	return b.String()
}

// Each file SkyDemon exports names the points as it has them: an ident only
// where a text is one, and what is neither a name nor an ident is left out.
func TestReadNames(t *testing.T) {
	t.Parallel()

	const otherGPX = `<gpx creator="Another"><rte><rtept lat="40" lon="9">`

	for _, tc := range []struct {
		why, data, want string
	}{
		{
			"a .gpx",
			testGPX(
				testPoint{51.20512, 9.608097, "Alpha &amp; Berg", "EDXA"},
				testPoint{50.585, 8.45, "", "ABAMO"},
				testPoint{50.2, 8.7, "", "DF123"},
				testPoint{50.1234, 8.1234, "Bravo\n  Field", "EDXB"},
				// The alternate.
				testPoint{49.8, 10.1, "Cola", "EDXC"},
			),
			`51.205120 9.608097 "EDXA" "Alpha & Berg" gpx` + "\n" +
				`50.585000 8.450000 "ABAMO" "" gpx fix` + "\n" +
				`50.200000 8.700000 "DF123" "" gpx` + "\n" +
				`50.123400 8.123400 "EDXB" "Bravo Field" gpx` + "\n" +
				`49.800000 10.100000 "EDXC" "Cola" gpx` + "\n",
		},
		{
			"a .gpx of what wasn't seen yet",
			testGPX(
				testPoint{40, 9, "ECHO (EDXA)", "Waypoint"},
				testPoint{41, 9, "ALPHA", "ALPHA"},
				testPoint{42, 9, "Cola", "VOR"},
				testPoint{43, 9, "", "VRP"},
				testPoint{44, 9, "", "Flag, Blue"},
				testPoint{45, 9, "3", ""},
				testPoint{46, 9, "4600N00900E", ""},
				testPoint{47, 9, "N 47°00'00&quot; E 009°00'00&quot;", "City"},
				testPoint{48, 9, "E2", "Waypoint"},
			),
			`40.000000 9.000000 "" "ECHO (EDXA)" gpx` + "\n" +
				`41.000000 9.000000 "ALPHA" "ALPHA" gpx` + "\n" +
				`42.000000 9.000000 "" "Cola" gpx` + "\n" +
				// Without a name there either.
				`43.000000 9.000000 "" "" gpx` + "\n" + `44.000000 9.000000 "" "" gpx` + "\n" +
				`45.000000 9.000000 "" "" gpx` + "\n" + `46.000000 9.000000 "" "" gpx` + "\n" +
				`47.000000 9.000000 "" "" gpx` + "\n" +
				`48.000000 9.000000 "E2" "E2" gpx` + "\n",
		},
		{
			"another program's .gpx, of two routes",
			otherGPX + `<name>ABAMO</name><sym>FIXAA</sym></rtept></rte>` +
				`<rte><rtept lat="41" lon="9"><name>The mill</name></rtept></rte></gpx>`,
			`40.000000 9.000000 "ABAMO" "ABAMO" other` + "\n" +
				`41.000000 9.000000 "" "The mill" other` + "\n",
		},
		{
			"a .gpx with positions that are none",
			otherGPX + `<name>Mill</name></rtept><rtept lat="91" lon="9"><name>Far</name></rtept>` +
				`<rtept lat="" lon="9"><name>Nowhere</name></rtept></rte></gpx>`,
			`40.000000 9.000000 "" "Mill" other` + "\n",
		},
		{
			"user waypoints",
			testOwn(testPoint{50.65, 7.45, "Mill at the dam", ""}, testPoint{50.9, 7.95, "", "BARN"}),
			`50.650000 7.450000 "" "Mill at the dam" own` + "\n" +
				`50.900000 7.950000 "BARN" "" own` + "\n",
		},
		{
			"another program's waypoints",
			strings.Replace(testOwn(testPoint{50.65, 7.45, "WPT012", ""}, testPoint{50.9, 7.95, "3", ""}),
				"SkyDemon", "Another", 1),
			`50.650000 7.450000 "" "WPT012" other, User waypoint` + "\n",
		},
		{
			"an .fpl",
			testFPL(
				testPoint{51.20512, 9.608097, "EDXA", "AIRPORT"},
				testPoint{50.585, 8.45, "ABAMO", "INT"},
				testPoint{50.2, 8.7, "COL", "VOR"},
				testPoint{50.1, 8.8, "ECHO", "INT-VRP"},
				testPoint{50, 8.9, "ALPHA", "INT-VRP"},
				testPoint{49.9, 9, "USR01", "USER WAYPOINT"},
				testPoint{50.1234, 8.1234, "EDXB", "AIRPORT"},
			),
			`51.205120 9.608097 "EDXA" "" fpl, Aerodrome` + "\n" +
				`50.585000 8.450000 "ABAMO" "" fpl fix` + "\n" +
				`50.200000 8.700000 "COL" "" fpl, Radio aid` + "\n" +
				`50.100000 8.800000 "ECHO" "" fpl, Reporting point` + "\n" +
				`50.000000 8.900000 "ALPHA" "" fpl, Reporting point` + "\n" +
				`50.123400 8.123400 "EDXB" "" fpl, Aerodrome` + "\n",
		},
		{
			"a .gfp",
			"FPN/RI:F:EDXA,N51123E009365:F:ABAMO,N50351E008270:F:N50000E010000:F:ABCDE,S01305W170599" +
				":F:BAD,N50600E010000",
			`51.205000 9.608333 "EDXA" "" gfp` + "\n" +
				`50.585000 8.450000 "ABAMO" "" gfp` + "\n" +
				`-1.508333 -170.998333 "ABCDE" "" gfp` + "\n",
		},
		{
			"a .gfp with a line end, and more than SkyDemon writes",
			"FPN/RI:DA:EDXA:AA:EDXB:F:EDXA,N51123E009365:F:ABAMO,N50351E008270.V23.COL,N50000E010000\r\n",
			`51.205000 9.608333 "EDXA" "" gfp` + "\n" + `50.585000 8.450000 "ABAMO" "" gfp` + "\n",
		},
	} {
		kind, err := fileKind([]byte(tc.data))
		if err != nil || kind != FileNames {
			t.Errorf("%s: is %q, %v", tc.why, kind, err)
		}

		got, err := readNames([]byte(tc.data))
		if err != nil {
			t.Errorf("%s: %v", tc.why, err)
		} else if text := namesText(got); text != tc.want {
			t.Errorf("%s:\n%swant\n%s", tc.why, text, tc.want)
		}
	}
}

// What names nothing is told by what it lacks.
func TestReadNamesWithout(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		why, data string
		code      ProblemCode
		detail    string
	}{
		{"nothing", `<gpx/>`, ProblemNoNames, "no route"},
		{
			"a track", `<gpx><trk><trkseg><trkpt lat="1" lon="2"/></trkseg></trk></gpx>`,
			ProblemNoNames, "a track, but no route",
		},
		{"no names", testGPX(testPoint{40, 9, "", ""}), ProblemNoNames, "points without names"},
		{"no names", testOwn(testPoint{40, 9, "", ""}), ProblemNoNames, "points without names"},
		{"an .fpl of none", testFPL(), ProblemNoNames, "no route"},
		{
			"an .fpl of codes made up", testFPL(testPoint{40, 9, "USR01", "USER WAYPOINT"}),
			ProblemNoNames, "points without names",
		},
		{"a .gfp of positions", "FPN/RI:F:N51123E009365", ProblemNoNames, "points without names"},
		{"half a .gpx", testGPX(testPoint{40, 9, "A", ""})[:300], ProblemDamaged, ""},
		{"half an .fpl", testFPL(testPoint{40, 9, "A", ""})[:200], ProblemDamaged, ""},
		{
			"too large a .gpx", "<gpx>" + strings.Repeat(" ", simbrief.MaxAnswer) + "</gpx>",
			ProblemTooLarge, "",
		},
	} {
		p := New("dev")

		_, err := p.open(OpenArg{Name: "it"}, []byte(tc.data))

		got := problemOf(err)
		if got.Code != tc.code || got.File != "it" || tc.detail != "" && got.Detail != tc.detail {
			t.Errorf("%s: %+v, want %s %q", tc.why, got, tc.code, tc.detail)
		}

		if p.known.len() > 0 || len(p.files) > 0 {
			t.Errorf("%s: something is there", tc.why)
		}
	}
}

// FuzzNames: a file that names points never stops the page, whatever is in it,
// and what it names can be stored, taken back, and shown on one line.
func FuzzNames(f *testing.F) {
	points := []testPoint{
		{51.20512, 9.608097, "Alpha &amp; Berg", "EDXA"},
		{50.585, 8.45, "", "ABAMO"},
		{-1.5, -171, "ABAMO", "INT"},
	}

	for _, seed := range []string{
		testGPX(points...), testFPL(points...), testOwn(points...),
		strings.Replace(testOwn(points...), "SkyDemon", "Another", 1),
		"FPN/RI:F:EDXA,N51123E009365:F:ABAMO,S50351W008270:F:N50100E010000",
	} {
		f.Add([]byte(seed))
		f.Add(encodings()["UTF-16 LE BOM"](strings.TrimPrefix(seed, charset.UTF8BOM)))
	}

	f.Fuzz(func(t *testing.T, data []byte) {
		got, err := readNames(data)
		if err != nil {
			notInternal(t, err)

			return
		}

		if got.len() == 0 || len(got.Points) > 2*maxKnown || len(got.Own) > maxOwn {
			t.Errorf("%d names", got.len())
		}

		p := New("dev")
		p.known = got

		names, err := p.names(None{})
		if err != nil {
			t.Fatal(err)
		}

		for _, one := range names.Names {
			if !position.ValidLatLon(one.Lat, one.Lon) || one.nameless() && one.From != NameGPX ||
				strings.ContainsAny(one.Name, "\r\n\t") || one.From != NameOwn &&
				one.Ident != "" && identIn(one.Ident) != one.Ident || one.Fix && !isFix(one.Ident) {
				t.Errorf("%+v", one)
			}
		}

		_, err = p.remember(names)
		if err != nil || namesText(p.known) != namesText(got) {
			t.Errorf("%v, as stored\n%swant\n%s", err, namesText(p.known), namesText(got))
		}
	})
}

// Names are kept once for each point, the newest, up to so many, those of
// before first to go.
func TestKnownNames(t *testing.T) {
	t.Parallel()

	named := func(north float64, id, name string, from NameFrom) NamedPoint {
		return NamedPoint{
			Lat: rounded(
				40 + north/position.MetersPerNM/60,
			),
			Lon:   9,
			Ident: id,
			Name:  name,
			From:  from,
			Fix:   name == "" && isFix(id),
		}
	}

	for _, tc := range []struct {
		why  string
		add  []NamedPoint
		want string
	}{
		{
			"the newest of two alike",
			[]NamedPoint{named(0, "ABAMO", "", NameGPX), named(5, "LIMBU", "", NameGPX)},
			`"LIMBU" "" gpx`,
		},
		{
			"the one that says more",
			[]NamedPoint{named(0, "EDXA", "Alpha", NameGPX), named(5, "EDXA", "", NameFPL)},
			`"EDXA" "Alpha" gpx`,
		},
		{
			"the newest, where they don't agree",
			[]NamedPoint{named(0, "EDXA", "Alpha", NameGPX), named(5, "EDXB", "", NameGFP)},
			`"EDXB" "" gfp`,
		},
		{
			"two points beside each other",
			[]NamedPoint{named(0, "ABAMO", "", NameGPX), named(150, "LIMBU", "", NameGPX)},
			`"ABAMO" "" gpx, "LIMBU" "" gpx`,
		},
		{
			"a SimBrief plan's beside an export's",
			[]NamedPoint{named(0, "ABAMO", "", NameSimBrief), named(0, "ABAMO", "", NameGPX)},
			`"ABAMO" "" simbrief, "ABAMO" "" gpx`,
		},
		{
			"none of nothing, nowhere, or of no file",
			[]NamedPoint{named(0, "", "", NameFPL), {Lat: 91, Ident: "ABAMO", From: NameGPX}, named(0, "ABAMO", "", "")},
			"",
		},
		{
			"none of SkyDemon's .gpx, until there is one",
			[]NamedPoint{
				named(0, "", "", NameGPX), named(0, "", "", NameGPX),
				named(1000, "", "", NameGPX), named(5, "EDXA", "", NameFPL),
			},
			`"" "" gpx, "EDXA" "" fpl`,
		},
		{
			"one that the next .gpx has no name of",
			[]NamedPoint{named(0, "EDXA", "", NameGFP), named(5, "", "", NameGPX)},
			`"EDXA" "" gfp`,
		},
		{
			"another program's beside SkyDemon's",
			[]NamedPoint{named(0, "", "WP1", NameOther), named(0, "ABAMO", "", NameGFP), named(0, "", "WP2", NameOther)},
			`"ABAMO" "" gfp, "" "WP2" other`,
		},
	} {
		known := &knownNames{Points: nil, Own: nil}
		for _, point := range tc.add {
			known.add(point)
		}

		got := make([]string, 0, len(known.Points))
		for _, p := range known.Points {
			got = append(got, fmt.Sprintf("%q %q %s", p.Ident, p.Name, p.From))
		}

		if text := strings.Join(got, ", "); text != tc.want {
			t.Errorf("%s: %s, want %s", tc.why, text, tc.want)
		}
	}

	known := &knownNames{Points: nil, Own: nil}

	// The .fpl has the kind, the .gpx the name, in any order.
	aid := named(0, "COL", "", NameFPL)
	aid.Kind = PointRadioAid
	full := named(5, "COL", "Cola", NameGPX)

	for _, both := range [][]NamedPoint{{aid, full}, {full, aid}} {
		known.add(both[0])
		known.add(both[1])

		if got := namesText(known); got != `40.000045 9.000000 "COL" "Cola" gpx, Radio aid`+"\n" {
			t.Errorf("of both files: %s", got)
		}

		known.Points = nil
	}

	for i := range maxKnown + 3 {
		known.add(named(float64(i)*1000, "ABAMO", "", NameGPX))
	}

	if len(known.Points) != maxKnown || known.Points[0] != named(3000, "ABAMO", "", NameGPX) {
		t.Errorf("%d kept, from %+v", len(known.Points), known.Points[0])
	}

	// A large file of another program pushes out only what such a one had.
	for i := range maxKnown + 3 {
		known.add(named(float64(i)*1000, "", "WP", NameOther))
	}

	if len(known.Points) != 2*maxKnown || known.Points[0] != named(3000, "ABAMO", "", NameGPX) ||
		known.Points[maxKnown] != named(3000, "", "WP", NameOther) {
		t.Errorf(
			"%d kept, from %+v and %+v",
			len(known.Points),
			known.Points[0],
			known.Points[maxKnown],
		)
	}

	own := make([]userwaypoints.Waypoint, 0, maxOwn+2)
	for i := range maxOwn + 2 {
		own = append(
			own,
			userwaypoints.Waypoint{Lat: float64(i) / 100, Lon: 9, Name: "Mill", Identifier: ""},
		)
	}

	known.addOwn(own)
	known.addOwn([]userwaypoints.Waypoint{{Lat: 1, Lon: 9, Name: "Barn", Identifier: ""}})

	if last := known.Own[len(known.Own)-1]; len(known.Own) != maxOwn || known.Own[0].Lat != 0.02 ||
		last.Name != "Barn" {
		t.Errorf("%d of the pilot's own, from %+v to %+v", len(known.Own), known.Own[0], last)
	}
}
