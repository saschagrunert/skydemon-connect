package webplan

import (
	"bytes"
	"compress/gzip"
	"errors"
	"fmt"
	"io"
	"slices"
	"strconv"
	"strings"
	"testing"

	gazetteer "github.com/saschagrunert/skydemon-connect/internal/places"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// testTowns are made-up places as the call towns takes them: one 550 m off
// D of testRoute's letters, a farm right at it, and one at E and F each.
func testTowns(t *testing.T) []byte {
	t.Helper()

	origin := gazetteer.Origin{Source: "test", Date: "2026-12-24", SHA256: "00"}

	data, _, err := gazetteer.Encode(origin, []gazetteer.Place{
		{Name: "Mühlwiese an der Probe", Lat: 43.005, Lon: 9, Country: "XA", Kind: 0},
		{Name: "  Neu\tAu ", Lat: 44, Lon: 9, Country: "XA", Kind: 0},
		{Name: "Weiler", Lat: 45.02, Lon: 9, Country: "XA", Kind: 0},
	})
	if err != nil {
		t.Fatal(err)
	}

	return data
}

// testTownRoute is testRoute of legs with the points of towns' letters as
// SkyDemon's towns.
func testTownRoute(towns string, legs ...string) []byte {
	types := map[byte]string{}
	for _, letter := range []byte(towns) {
		types[letter] = route.TypeTown
	}

	return testTypedRoute(types, legs...)
}

// testTypedRoute is testRoute of legs with the points of the letters as those
// of SkyDemon's types.
func testTypedRoute(types map[byte]string, legs ...string) []byte {
	out := testRoute("", -1, legs...)

	for letter, typ := range types {
		at := `To="N` + strconv.Itoa(40+int(letter-'A')) + `0000.00 E0090000.00" ToType="`
		out = strings.ReplaceAll(out, at+`Aerodrome"`, at+typ+`"`)
	}

	return []byte(out)
}

// The towns of a route have GeoNames' names once these are read, which the
// list asks for as long as they aren't; a place too far from a town isn't
// it, and only a town is asked for.
func TestTowns(t *testing.T) {
	t.Parallel()

	p := New("dev")
	names := func() []string {
		points := p.pointsOf(p.files[0].Routes[0])
		out := make([]string, len(points))

		for i, name := range points {
			out[i] = fmt.Sprintf("%s %t %s%s", name.ID, name.Coded, name.Kind, name.Name)
		}

		return out
	}

	testOpen(t, p, "a", testTownRoute("DEF", "ACDEFB"))

	before := []string{
		"Start false Aerodrome",
		"1 false Aerodrome",
		"2 false Town",
		"3 false Town",
		"4 false Town",
		"End false Aerodrome",
	}
	if got := names(); !slices.Equal(got, before) || !p.listing().Towns {
		t.Errorf("before: %q, wanted: %t", got, p.listing().Towns)
	}

	list, err := p.towns(None{}, testTowns(t))
	if err != nil {
		t.Fatal(err)
	}

	after := []string{
		"Start false Aerodrome",
		"1 false Aerodrome",
		"Mühlwiese an der Probe true Town",
		"Neu Au true Town",
		"4 false Town",
		"End false Aerodrome",
	}
	if got := names(); !slices.Equal(got, after) || list.Towns {
		t.Errorf("after: %q, wanted: %t", got, list.Towns)
	}

	if via := list.Flights[0].Routes[0].Via; via == nil || *via != "Neu Au" {
		t.Error("not via the town nearest to its middle")
	}
}

// An alternate that no list and no file has a name for is near a place, as
// the points of the legs are, once there are places, which the list asks for
// though no point of the route is a town, but not before the airfields' names
// are there. The route's start, which has a code, isn't.
func TestNearAlternate(t *testing.T) {
	t.Parallel()

	const last = "</PrimaryRoute>"

	p := openedPlanner(t, opening{Name: exampleFile, With: []string{
		last, `<Alternate To="N430000.00 E0090000.00" ToType="Aerodrome" />` + last,
	}})

	expect := func(near string) {
		t.Helper()

		one := p.listing().Flights[0]
		if got := *one.Routes[0].Alternate; got.Coded || got.Name != "" || got.Near != near {
			t.Errorf("%+v, want near %q", got, near)
		}

		if one.From.Near != "" {
			t.Errorf("from near %q", one.From.Near)
		}
	}

	expect("")

	airports := p.places
	// None were asked for yet, or the page gave the empty list it starts with.
	for _, none := range []*places{nil, {All: nil}} {
		if p.places = none; p.listing().Towns {
			t.Errorf("asked for before the airfields' names, with %+v", none)
		}
	}

	if p.places = airports; !p.listing().Towns {
		t.Error("not asked for")
	}

	list, err := p.towns(None{}, testTowns(t))
	if err != nil {
		t.Fatal(err)
	}

	expect("Mühlwiese an der Probe")

	if list.Towns {
		t.Error("asked for again")
	}

	// One with a name needs no other.
	named := openedPlanner(t, opening{Name: exampleFile, With: []string{
		last, `<Alternate To="N504607.54 E0070950.15" ToType="Aerodrome" />` + last,
	}})
	if list := named.listing(); !list.Flights[0].Routes[0].Alternate.Coded || list.Towns {
		t.Errorf("%+v, asked for: %t", *list.Flights[0].Routes[0].Alternate, list.Towns)
	}
}

// The places are the same gzipped and ungzipped, and what is neither changes
// nothing.
func TestTownsBytes(t *testing.T) {
	t.Parallel()

	zipped := testTowns(t)

	z, err := gzip.NewReader(bytes.NewReader(zipped))
	if err != nil {
		t.Fatal(err)
	}

	plain, err := io.ReadAll(z)
	if err != nil {
		t.Fatal(err)
	}

	p := New("dev")
	testOpen(t, p, "a", testTownRoute("DEF", "ACDEFB"))

	for name, data := range map[string][]byte{
		"none": nil, "another": []byte("no places"), "gzipped, cut": zipped[:len(zipped)-9],
		"cut": plain[:len(plain)-1],
	} {
		_, err := p.towns(None{}, data)

		problem, ok := errors.AsType[*problemError](err)
		if !ok || problem.Code != ProblemDamaged {
			t.Errorf("%s: %v", name, err)
		}
	}

	if !p.listing().Towns {
		t.Error("not wanted after what isn't one")
	}

	for name, data := range map[string][]byte{"gzipped": zipped, "ungzipped": plain} {
		p.geoNames = nil

		list, err := p.towns(None{}, data)
		if err != nil || list.Towns || p.geoNames.Len() != 3 {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// Names of towns are asked for only where a file open has a town.
func TestTownsWanted(t *testing.T) {
	t.Parallel()

	p := New("dev")

	if p.listing().Towns {
		t.Error("wanted with nothing open")
	}

	testOpen(t, p, "a", []byte(testRoute("", -1, "ACB")))

	if p.listing().Towns {
		t.Error("wanted without a Town")
	}

	town := testOpen(t, p, "b", testTownRoute("C", "ACE"))

	if !p.listing().Towns {
		t.Error("not wanted with a Town")
	}

	list, err := p.closeFile(FileArg{File: town.Head.ID})
	if err != nil || list.Towns {
		t.Errorf("wanted after the town was closed: %t, %v", list.Towns, err)
	}
}

// Routes are told apart by a town they go over, where it has a name.
func TestTownsVia(t *testing.T) {
	t.Parallel()

	p := New("dev")

	_, err := p.airports(None{}, []byte("airports\t2026-12-24\n"+
		"A\tEDAA\t\t40\t9\t\nA\tEDBB\t\t41\t9\t\n"))
	if err != nil {
		t.Fatal(err)
	}

	testOpen(t, p, "a", testTownRoute("DE", "ADB"))
	testOpen(t, p, "b", testTownRoute("DE", "AEB"))
	testOpen(t, p, "c", testTownRoute("DEF", "AFB"))

	list, err := p.towns(None{}, testTowns(t))
	if err != nil {
		t.Fatal(err)
	}

	got := []string{}

	for _, r := range list.Flights[0].Routes {
		if r.Via == nil {
			got = append(got, "none")
		} else {
			got = append(got, *r.Via)
		}
	}

	if want := []string{"Mühlwiese an der Probe", "Neu Au", "none"}; !slices.Equal(got, want) {
		t.Errorf("via %q, want %q", got, want)
	}
}
