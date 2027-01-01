package webplan

import (
	"fmt"
	"strings"
	"testing"
)

// findPlanner has airfields and radio aids made up around the example's route,
// whose points it gives.
func findPlanner(t *testing.T) (*Planner, []RoutePoint) {
	t.Helper()

	p := openedPlanner(t, opening{Name: exampleFile})

	_, err := p.airports(None{}, []byte(strings.Join([]string{
		"airports\t2026-06-20",
		"V\tSGB\tFar Away\t-33.00000\t18.00000\t\t",
		"A\tEDFE\tFrankfurt-Egelsbach\t49.97192\t8.63034\t384\t",
		"H\tEDXH\tSiegen Hospital\t50.40000\t8.02000\t900\t",
		"R\tE\t\t50.45000\t8.30000\t\tEDGS EDXH",
		"V\tSGB\tSiegburg\t50.45089\t7.80507\t\t",
		"I\tQQQQQ\t\t50.45110\t7.80500\t\t",
		"A\tEDGS\tSiegerland\t50.70800\t8.08300\t1966\t",
		"A\tEDKB\tBonn-Hangelar\t50.76876\t7.16393\t197\t",
		"A\tEDKM\tSankt Märgen (Süd)\t50.90000\t7.20000\t197\t",
		"R\tE\t\t50.91000\t7.40000\t\tEDKM",
		"V\tSGBX\tElsewhere\t51.00000\t8.00000\t\t",
		"",
	}, "\n")))
	if err != nil {
		t.Fatal(err)
	}

	return p, sketched(t, p, 0, Picks{}).Points
}

func TestFind(t *testing.T) {
	t.Parallel()

	p, points := findPlanner(t)

	_, err := p.remember(Names{Names: []NamedPoint{
		{
			Lat: 50.5, Lon: 8, Ident: "", Name: "Siegen Nord", Kind: PointReportingPoint,
			From: NameGPX,
		},
		{Lat: 50.6, Lon: 7.9, Ident: "", Name: "My lake", Kind: PointUserWaypoint, From: NameOwn},
		// The .gpx has the radio aid, too.
		{Lat: 50.45089, Lon: 7.80508, Ident: "SGB", Name: "", Kind: PointRadioAid, From: NameFPL},
	}})
	if err != nil {
		t.Fatal(err)
	}

	for text, want := range map[string]string{
		// The one far away isn't offered, and the codes that go on come later.
		"sgb":   "Radio aid SGB here, Radio aid SGBX",
		" EDGS": "Aerodrome EDGS, Reporting point E",
		"EDG":   "Aerodrome EDGS",
		// By names, those with runways before others, and nearer ones first.
		"siegerland":       "Aerodrome EDGS",
		"sieg":             "Reporting point Siegen Nord, Aerodrome EDGS, Radio aid SGB here, Aerodrome EDXH",
		"hangelar":         "Aerodrome EDKB here",
		"bonn hangelar":    "Aerodrome EDKB here",
		"Bonn-Hangelar":    "Aerodrome EDKB here",
		"märgen":           "Aerodrome EDKM",
		"sankt margen sud": "Aerodrome EDKM",
		"my  LAKE":         "User waypoint My lake",
		"lake":             "User waypoint My lake",
		// By its letter alone, or with one of the airfields it is for.
		"e":                      "Reporting point E, Reporting point E",
		"edkm e":                 "Reporting point E",
		"E EDGS":                 "Reporting point E",
		"N EDGS":                 "",
		"edkm":                   "Aerodrome EDKM, Reporting point E",
		"angelar":                "",
		"s":                      "",
		"":                       "",
		"-":                      "",
		"50.5605, 8.0747":        "Waypoint 50.5605, 8.0747",
		"503338N0081029E":        "Waypoint 503338N0081029E",
		"5033n 00810e":           "Waypoint 5033N 00810E",
		"50N008E":                "Waypoint 50N008E",
		"5033N008E":              "",
		"5070N00810E":            "",
		"95.5605, 7.1747":        "",
		"50.5 8.0":               "Waypoint Siegen Nord",
		"N503338.00 E0081029.00": "Waypoint N503338.00 E0081029.00",
	} {
		got, err := p.find(FindPointsArg{Text: text, Points: points})
		if err != nil {
			t.Fatal(err)
		}

		var all []string

		for _, one := range got.Found {
			said := fmt.Sprintf("%s %s", one.Point.Kind, one.Point.ID)
			if one.Here {
				said += " here"
			}

			all = append(all, said)
		}

		if said := strings.Join(all, ", "); said != want {
			t.Errorf("%q: %q, not %q", text, said, want)
		}
	}

	_, err = p.find(FindPointsArg{Text: "SGB"})
	if got := problemOf(err); err == nil || got.Code != ProblemBadCall {
		t.Errorf("%+v", got)
	}
}

// A point goes where it is the least way more, at the altitude of the leg there.
func TestFindPlace(t *testing.T) {
	t.Parallel()

	p, points := findPlanner(t)
	points[2].LevelFt, points[2].LevelAtEnd = 5500, true

	for text, want := range map[string]struct {
		at, ft int
		more   float64
	}{
		"EDKM": {1, 4500, 13.9},
		// Right on the second leg.
		"50.57, 7.5565": {2, 5500, 0},
		"EDGS":          {2, 5500, 24.2},
	} {
		one := foundFirst(t, p, text, points)
		if one.At != want.at || one.Point.LevelFt != want.ft || one.MoreNM != want.more ||
			one.Point.LevelAtEnd != (want.at == 2) || one.Point.Own != nil {
			t.Errorf("%s: %+v, not %+v", text, one, want)
		}
	}
}

// A place on a map is the point nearest to it, where one is near, and no field
// without runways, nor a waypoint of instrument flight.
func TestPointAt(t *testing.T) {
	t.Parallel()

	p, _ := findPlanner(t)

	for _, tc := range []struct {
		lat, lon, nm float64
		want         string
	}{
		{50.71, 8.08, 1, "Aerodrome EDGS Siegerland"},
		{50.71, 8.08, 0.05, "Waypoint 504236N0080448E "},
		{50.4511, 7.805, 1, "Radio aid SGB Siegburg"},
		{50.45, 8.299, 1, "Reporting point E EDGS EDXH"},
		{50.4, 8.02, 1, "Waypoint 502400N0080112E "},
	} {
		got, err := p.pointAt(PointAtArg{Lat: tc.lat, Lon: tc.lon, NM: tc.nm})
		if text := string(got.Kind) + " " + got.ID + " " + got.Name; err != nil ||
			text != tc.want || got.Own != nil || got.LevelFt != 0 {
			t.Errorf("%+v: %q, %v", tc, text, err)
		}
	}

	_, err := p.pointAt(PointAtArg{Lat: 91, Lon: 0, NM: 1})
	if got := problemOf(err); err == nil || got.Code != ProblemBadCall {
		t.Error(err)
	}
}
