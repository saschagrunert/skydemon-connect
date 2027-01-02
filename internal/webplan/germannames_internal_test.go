package webplan

import (
	"regexp"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/ident"
)

// worldPlanner has airports that Germans call by another name than the file, the
// radio aids of these, and airfields of codes that begin as those names do.
func worldPlanner(t *testing.T) *Planner {
	t.Helper()

	return placesPlanner(t,
		"A\tSIEG\tFar Field\t-20.00000\t-49.00000\t1000\t\tBR",
		"A\tSYLT\tFarther\t5.00000\t-59.00000\t100\t\tGY",
		"A\tMUN\tNot So Far\t9.20000\t-64.10000\t500\t\tVE",
		"M\tMUNX\tWith Reports\t30.00000\t10.00000\t500\t\tLY",
		"A\tLOXM\tMun Meadow\t47.90000\t16.20000\t900\t\tAT",
		"M\tLOWW\tVienna International\t48.11030\t16.56970\t600\t\tAT",
		"N\tWIE\tWien\t48.20000\t16.50000\t\t",
		"M\tEDDM\tMunich\t48.35370\t11.77500\t1487\t\tDE",
		"N\tMNE\tMünchen\t48.40000\t11.70000\t\t",
		"A\tEDMU\tMunster Field\t48.50000\t10.00000\t1487\t\tDE",
		"A\tEDGS\tSiegerland\t50.70770\t8.08300\t1966\t\tDE",
		"A\tEDKB\tBonn-Hangelar\t50.76900\t7.16300\t197\t\tDE",
		"M\tEDDK\tCologne Bonn\t50.86590\t7.14270\t302\t\tDE",
		"M\tEDXW\tWesterland\t54.91320\t8.34050\t51\t\tDE",
	)
}

// A pasted route knows an airport by its German name, also where a radio aid has
// that, and also without umlauts, and an airfield at the other end of the world by a
// code only from there.
func TestRouteTextGermanNames(t *testing.T) {
	t.Parallel()

	p := worldPlanner(t)

	for text, want := range map[string]string{
		"EDKB München":   "Aerodrome EDKB, Aerodrome EDDM",
		"Muenchen EDKB":  "Aerodrome EDDM, Aerodrome EDKB",
		"EDKB munich":    "Aerodrome EDKB, Aerodrome EDDM",
		"EDKB Wien":      "Aerodrome EDKB, Aerodrome LOWW",
		"köln wien":      "Aerodrome EDDK, Aerodrome LOWW",
		"Koeln Muenchen": "Aerodrome EDDK, Aerodrome EDDM",
		"Köln/Bonn EDDM": "Aerodrome EDDK, Aerodrome EDDM",
		"EDKB sylt":      "Aerodrome EDKB, Aerodrome EDXW",
		"sylt EDKB":      "Aerodrome EDXW, Aerodrome EDKB",
		"SIEG SYLT":      "Aerodrome SIEG, Aerodrome SYLT",
		"EDKB MNE EDDM":  "Aerodrome EDKB, Radio aid MNE, Aerodrome EDDM",
		"EDKB SIEG":      "Aerodrome EDKB, Aerodrome SIEG",
		// On the way a radio aid may as well be meant.
		"EDKB München EDDK":   "Aerodrome EDKB, Radio aid MNE, Aerodrome EDDK",
		"EDKB MNE":            "Aerodrome EDKB, Radio aid MNE",
		"EDKB Munster Field":  "Aerodrome EDKB, Aerodrome EDMU",
		"EDKB Bonn-Hangelar.": "Aerodrome EDKB",
	} {
		if said := withKinds(p.readText(text).Points); said != want {
			t.Errorf("%q: %q, not %q", text, said, want)
		}
	}
}

// withKinds are the points with their kinds.
func withKinds(points []RoutePoint) string {
	all := make([]string, len(points))
	for i, one := range points {
		all[i] = string(one.Kind) + " " + one.ID
	}

	return strings.Join(all, ", ")
}

// Where nothing says what is near the first point is in the pilot's country, or else
// an airport with reports; after a flight of another day it is near that.
func TestSuggestFirst(t *testing.T) {
	t.Parallel()

	p := worldPlanner(t)

	check := func(text, country, want string) {
		t.Helper()

		got, err := p.suggest(SuggestArg{Before: text, After: "", Country: country})
		if err != nil {
			t.Fatal(err)
		}

		all := make([]string, len(got.Found))
		for i, one := range got.Found {
			all[i] = one.Before
		}

		if said := strings.Join(all, " "); said != want {
			t.Errorf("%q in %q: %q, not %q", text, country, said, want)
		}
	}

	check("mün", "DE", "EDDM EDMU LOXM MNE")
	check("mün", "AT", "LOXM EDDM EDMU MNE")
	// With no country a whole code is meant, and then an airport with reports.
	check("mun", "", "MUN MUNX EDDM LOXM")
	check("sieg", "DE", "EDGS SIEG")
	check("sieg", "BR", "SIEG EDGS")
	check("sylt", "DE", "EDXW SYLT")
	check("koel", "DE", "EDDK")
	// Abroad the nearest first, and as with no country for one without airfields.
	check("wes", "AT", "EDXW")
	check("fa", "DE", "")
	check("mun", "XX", "MUN MUNX EDDM LOXM")

	_, err := p.remember(Names{Names: []NamedPoint{
		{Lat: 48.1, Lon: 16.5, Ident: "LOWW", Kind: PointAerodrome, From: NameGPX},
		{Lat: 50.7, Lon: 8, Ident: "FAR", Kind: PointRadioAid, From: NameGPX},
	}})
	if err != nil {
		t.Fatal(err)
	}

	// Near Vienna, where the last file has an airfield.
	check("mün", "DE", "LOXM EDDM EDMU MNE")
}

// The names are of airports by their ICAO codes, and as a pilot may type them.
func TestGermanNames(t *testing.T) {
	t.Parallel()

	codeRE := regexp.MustCompile(`^[A-Z]{4}$`)

	for code, names := range germanNames() {
		if !codeRE.MatchString(code) || len(names) == 0 {
			t.Errorf("%q has %q", code, names)
		}

		for _, name := range names {
			if len(ident.Plain(name, ident.MaxName)) < leastName {
				t.Errorf("%q of %s is too short", name, code)
			}
		}
	}
}
