package webplan

import (
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// bordersOf is what the plan of the example's flight says of borders, "" for
// nothing, with its airfields in these countries: EDKB, EDFE and, where its
// reporting point NOVEM is another airfield, that one.
func bordersOf(t *testing.T, rules Rules, from, dest, between string) string {
	t.Helper()

	p := openedPlanner(t, opening{Name: exampleFile})

	for i := range p.places.All {
		switch one := &p.places.All[i]; one.Code {
		case "EDKB":
			one.Country = from
		case "EDFE":
			one.Country = dest
		case "NOVEM":
			if between != "" {
				one.Kind, one.Country = PointAerodrome, between
			}
		}
	}

	r := p.flights[0].Routes[0]
	r.Head.Rules = rules
	r.Route.Points[3].Aerodrome = between != ""

	notes := p.borderNote(r)
	if len(notes) == 0 {
		return ""
	}

	if len(notes) > 1 || notes[0].Code != NoteBorder || notes[0].Check || notes[0].Of != "" {
		t.Errorf("%+v", notes)
	}

	return notes[0].Text
}

func TestBorderNote(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ from, dest, between, want string }{
		{"DE", "DE", "", ""},
		{"DE", "AT", "", "into Austria"},
		{"AT", "DE", "", "into Germany"},
		// By an airfield on the way, there and back or farther.
		{"DE", "DE", "CH", "into Switzerland"},
		{"DE", "DE", "DE", ""},
		{"DE", "IT", "AT", "into Austria and Italy"},
		// What has a code of its own, but no border to the country.
		{"US", "PR", "", ""},
		{"PR", "VI", "", ""},
		{"GB", "JE", "", "into Jersey"},
		{"CH", "LI", "AT", "into Austria"},
		// Where a country isn't known, nothing is said of it.
		{"", "AT", "", ""},
		{"", "DE", "AT", "a border"},
		{"DE", "", "", ""},
		{"DE", "ZZ", "", ""},
		{"DE", "AT", "ZZ", "into Austria"},
	} {
		want := tc.want
		if want != "" {
			want = "Crosses " + want +
				": this needs a flight plan, unless the countries' AIPs say otherwise."
		}

		if got := bordersOf(t, RulesVFR, tc.from, tc.dest, tc.between); got != want {
			t.Errorf("%+v: %q", tc, got)
		}
	}

	for _, rules := range []Rules{RulesIFR, RulesMixed} {
		if got := bordersOf(t, rules, "DE", "AT", ""); got != "" {
			t.Errorf("%s: %q", rules, got)
		}
	}
}

// An airfield beside a point tells its country only from nearer by than its
// name, but for a large airport of that name.
func TestCountryAt(t *testing.T) {
	t.Parallel()

	read, err := readPlaces([]byte("airports\t2026-06-20\n" +
		"A\tLSXA\tStrip\t47.000\t8.000\t\t\tCH\n" +
		"M\tLSXB\tLarge\t48.000\t8.000\t\t\tCH\n"))
	if err != nil {
		t.Fatal(err)
	}

	p := New("test")
	p.places = read

	// A minute of latitude is a mile.
	for _, tc := range []struct {
		lat       float64
		aerodrome bool
		want      string
	}{
		{47.000, true, "CH"},
		{47.007, true, "CH"},
		{47.007, false, "CH"},
		{47.010, true, ""},
		{48.025, true, "CH"},
		{48.025, false, ""},
		{48.040, true, ""},
	} {
		point := &flightplan.Point{Lat: tc.lat, Lon: 8, Aerodrome: tc.aerodrome}
		if got, _ := p.countryAt(point); got != tc.want {
			t.Errorf("%+v: %q", tc, got)
		}
	}

	// SkyDemon's own file has it as that airfield.
	p.known.Points = []NamedPoint{
		{Lat: 47.01, Lon: 8, Ident: "LSXA", Kind: PointAerodrome, From: NameGPX},
	}

	point := &flightplan.Point{Lat: 47.01, Lon: 8, Aerodrome: true}
	if got, _ := p.countryAt(point); got != "CH" {
		t.Errorf("by its code: %q", got)
	}
}

// The plan has it once the airfields are read, also where that is after the
// file was opened, and once however often they are.
func TestBorderInPlan(t *testing.T) {
	t.Parallel()

	p := openedPlanner(t, opening{Name: exampleFile})

	data, err := os.ReadFile(exampleDir + "airports.txt")
	if err != nil {
		t.Fatal(err)
	}

	told := func() int {
		n := 0

		for _, one := range planOf(t, p, 0, Picks{}).Notes {
			if one.Code == NoteBorder {
				n++
			}
		}

		return n
	}

	if told() != 0 {
		t.Error("within Germany")
	}

	abroad := regexp.MustCompile(`(?m)^(M\tEDFE\t.*)DE$`).ReplaceAll(data, []byte("${1}FR"))

	for range 2 {
		_, err = p.airports(None{}, abroad)
		if err != nil {
			t.Fatal(err)
		}

		if got := told(); got != 1 {
			t.Errorf("into France: %d", got)
		}
	}
}

// Each line has a code and a name, or the code of a country that has one, in
// the order of the codes.
func TestCountryNames(t *testing.T) {
	t.Parallel()

	form := regexp.MustCompile(`^[A-Z]{2} (=[A-Z]{2}|(the )?\p{Lu}[\p{L} -]+)$`)
	lines := strings.Split(strings.TrimSuffix(countryNames, "\n"), "\n")

	if !slices.IsSorted(lines) {
		t.Error("not in order")
	}

	for i, line := range lines {
		code, name, _ := strings.Cut(line, " ")
		whole, isPart := strings.CutPrefix(name, "=")

		if !form.MatchString(line) || i > 0 && strings.HasPrefix(lines[i-1], code) ||
			isPart && (countryNamed(whole) == "" || strings.HasPrefix(countryNamed(whole), "=")) {
			t.Errorf("%q", line)
		}
	}
}
