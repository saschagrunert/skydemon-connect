package pln_test

import (
	"bytes"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/pln"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// world is the sim's airports, Bonn-Hangelar, Siegerland and
// Leipzig/Halle among a whole world's, the others far away, and
// Nörvenich's, within 1 NM of its VOR, which is no aerodrome.
func world() []position.Airport {
	airports := []position.Airport{
		{Ident: "EDKB", Lat: 50.7688, Lon: 7.1631},
		{Ident: "EDGS", Lat: 50.7077, Lon: 8.0828},
		{Ident: "EDDP", Lat: 51.4239, Lon: 12.2364},
		{Ident: "ETSN", Lat: 50.8312, Lon: 6.6582},
	}

	for i := len(airports); i < position.WholeWorld; i++ {
		airports = append(airports, position.Airport{Ident: "FAR", Lat: -80, Lon: float64(i) / 10})
	}

	return airports
}

// testRoute has each kind of point: airports of the sim's, at its ends and
// en route, named by openAIP or not, a VOR and reporting points named by
// openAIP or not, a radio aid without a name, towns named by GeoNames or
// not, the pilot's own user waypoint, a strip the sim lacks, named or
// not, and an unknown point; at FL55, a leg at 2300 ft. The destination's
// name needs escaping.
func testRoute() *route.Route {
	return &route.Route{
		Name:        "Bonn-Hangelar - Leipzig & <Halle>",
		LevelFt:     5500,
		FlightLevel: true,
		VFR:         true,
		Points: []route.Point{
			{
				Lat: 50.768764, Lon: 7.163931, Aerodrome: true, Type: "Aerodrome",
				Name: "Bonn-Hangelar", Ident: "EDKB", Code: "EDKB", NameFrom: route.FromOpenAIP,
			},
			{
				Lat: 50.560556, Lon: 7.174722, LevelFt: 2300, Type: "ReportingPoint",
				Name: "ECHO (EDKB)", Ident: "E", NameFrom: route.FromOpenAIP,
			},
			{
				Lat: 50.608333, Lon: 6.752556, LevelFt: 5500, FlightLevel: true,
				Type: "ReportingPoint",
			},
			{
				Lat: 50.822667, Lon: 6.636528, LevelFt: 5500, FlightLevel: true, Type: "RadioAid",
				Name: "NOERVENICH", Ident: "NVO", Code: "NVO", NameFrom: route.FromOpenAIP,
			},
			{
				Lat: 50.66, Lon: 6.79, LevelFt: 5500, FlightLevel: true, Type: "Town",
				Name: "Euskirchen", Ident: "EUSKI", NameFrom: route.FromGeoNames,
			},
			{Lat: 50.9, Lon: 7.5, LevelFt: 5500, FlightLevel: true, Type: "Town"},
			{Lat: 51.0, Lon: 8.0, LevelFt: 5500, FlightLevel: true, Type: "UserWaypoint"},
			{
				Lat: 50.707778, Lon: 8.082778, LevelFt: 5500, FlightLevel: true, Aerodrome: true,
				Type: "Aerodrome", Name: "Siegerland", Ident: "EDGS", Code: "EDGS",
			},
			{Lat: 50.95, Lon: 8.5, LevelFt: 5500, FlightLevel: true, Type: "RadioAid"},
			{
				Lat: 51.1, Lon: 9.0, LevelFt: 5500, FlightLevel: true, Aerodrome: true,
				Type: "Aerodrome", Name: "Mühlwiese", Ident: "MUHLW", NameFrom: route.FromOpenAIP,
			},
			{
				Lat: 51.2, Lon: 10.0, LevelFt: 5500, FlightLevel: true, Aerodrome: true,
				Type: "Aerodrome",
			},
			{Lat: 51.3, Lon: 11.0, LevelFt: 5500, FlightLevel: true, Type: "Unknown"},
			{
				Lat: 51.423985, Lon: 12.236389, LevelFt: 5500, FlightLevel: true, Aerodrome: true,
				Type: "Aerodrome", Name: `Leipzig & "Halle" <Schkeuditz>`, Ident: "EDDP",
				Code: "EDDP", NameFrom: route.FromOpenAIP,
			},
		},
	}
}

// IDs used already, e.g. by another route's user waypoints, are taken:
// a name's ident gets a digit, a kind the next free number; the others
// are named as by Waypoints, also the airports by their codes.
func TestWaypointsBesides(t *testing.T) {
	t.Parallel()

	r := testRoute()

	alone, err := pln.Waypoints(r, world())
	if err != nil {
		t.Fatal(err)
	}

	besides, err := pln.WaypointsBesides(r, world(), []string{"E", "TWN01", "EDGS"})
	if err != nil || len(besides) != len(alone) {
		t.Fatalf("%+v, %v", besides, err)
	}

	for i, want := range alone {
		switch got := besides[i].ID; want.ID {
		case "E":
			if got != "E2" {
				t.Errorf("point %d: %q, want E2", i, got)
			}
		case "TWN01":
			if got != "TWN02" {
				t.Errorf("point %d: %q, want TWN02", i, got)
			}
		default:
			if got != want.ID {
				t.Errorf("point %d: %q, want %q", i, got, want.ID)
			}
		}
	}
}

// The plan of a route with each kind of point is as golden: airports by
// their codes, every other point a user waypoint named by its name's
// ident, else by its kind, at the leg's altitude, the names escaped, in
// Windows' lines after a byte order mark.
func TestWrite(t *testing.T) {
	t.Parallel()

	got, wps, err := pln.Write(testRoute(), 5500, world())
	if err != nil {
		t.Fatal(err)
	}

	ids := make([]string, 0, len(wps))
	for _, wp := range wps {
		ids = append(ids, wp.ID)
	}

	want := []string{
		"EDKB", "E", "VRP01", "NVO", "EUSKI", "TWN01", "USR01", "EDGS", "NAV01", "MUHLW", "AD01",
		"WPT01", "EDDP",
	}
	if !slices.Equal(ids, want) {
		t.Errorf("waypoints %q, want %q", ids, want)
	}

	text, ok := bytes.CutPrefix(got, []byte("\uFEFF"))
	if !ok {
		t.Error("no byte order mark")
	}

	lines := strings.Split(string(text), "\r\n")
	if lines[len(lines)-1] != "" || slices.ContainsFunc(lines, func(l string) bool {
		return strings.Contains(l, "\n")
	}) {
		t.Error("not in Windows' lines, ending with one")
	}

	golden, err := os.ReadFile(filepath.Join("testdata", "route.pln"))
	if err != nil {
		t.Fatal(err)
	}

	if s := strings.Join(lines, "\n"); s != string(golden) {
		t.Errorf("plan:\n%s\nwant:\n%s", s, golden)
	}
}

// The departure and the destination are user waypoints where the sim has
// no airport at them, by their positions on the ground. Only the sim's
// list makes an aerodrome its airport, not openAIP's ICAO code, nor a
// code of the sim's that is none. A cruise below 0 is 0, and IFR is IFR.
func TestWriteEnds(t *testing.T) {
	t.Parallel()

	r := &route.Route{
		Points: []route.Point{
			{Lat: 50.5, Lon: 7.5, Type: "UserWaypoint"},
			{
				Lat: 51.1, Lon: 9.0, LevelFt: 3000, Aerodrome: true, Type: "Aerodrome",
				Name: "Somewhere", Ident: "EDXY", Code: "EDXY",
			},
			{Lat: 51.15, Lon: 9.5, LevelFt: 3000, Aerodrome: true, Type: "Aerodrome"},
			{
				Lat: 51.2, Lon: 10.0, LevelFt: 3000, Aerodrome: true, Type: "Aerodrome",
				Ident: "EDXZ",
			},
		},
	}

	sim := []position.Airport{{Ident: "DE-0123", Lat: 51.15, Lon: 9.5}}

	got, wps, err := pln.Write(r, -100, sim)
	if err != nil {
		t.Fatal(err)
	}

	if slices.ContainsFunc(wps, func(wp pln.Waypoint) bool { return wp.Airport }) {
		t.Errorf("airports in %+v", wps)
	}

	for _, want := range []string{
		"<Title>USR01 to EDXZ</Title>",
		"<FPType>IFR</FPType>",
		"<CruisingAlt>0</CruisingAlt>",
		"<DepartureID>USR01</DepartureID>",
		`<DepartureLLA>N50° 30' 0.00",E7° 30' 0.00",+000000.00</DepartureLLA>`,
		"<DestinationID>EDXZ</DestinationID>",
		`<DestinationLLA>N51° 12' 0.00",E10° 0' 0.00",+000000.00</DestinationLLA>`,
		"<DepartureName>USR01</DepartureName>",
		"<DestinationName>EDXZ</DestinationName>",
		"<ATCWaypoint id=\"EDXY\">\r\n            <ATCWaypointType>User</ATCWaypointType>\r\n" +
			`            <WorldPosition>N51° 6' 0.00",E9° 0' 0.00",+003000.00</WorldPosition>`,
		"<ATCWaypoint id=\"AD01\">\r\n            <ATCWaypointType>User</ATCWaypointType>",
		"<ATCWaypoint id=\"EDXZ\">\r\n            <ATCWaypointType>User</ATCWaypointType>",
	} {
		if !bytes.Contains(got, []byte(want)) {
			t.Errorf("no %q in\n%s", want, got)
		}
	}
}

// A route of one point makes no plan.
func TestWriteTooShort(t *testing.T) {
	t.Parallel()

	_, _, err := pln.Write(&route.Route{Points: []route.Point{{Lat: 50, Lon: 7}}}, 0, nil)
	if err == nil {
		t.Error("no error")
	}
}

// Positions are degrees, minutes and seconds to a hundredth, rounded so
// that 60 seconds carry on into the minute and the degree, with their
// hemispheres, 0 north and east, and the altitude in feet, signed, to six
// digits.
func TestWorldPosition(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		lat, lon float64
		altFt    int
		want     string
	}{
		{50.203056, 12.915, 1991, `N50° 12' 11.00",E12° 54' 54.00",+001991.00`},
		{-33.780417, -70.245, 0, `S33° 46' 49.50",W70° 14' 42.00",+000000.00`},
		{0, 0, 0, `N0° 0' 0.00",E0° 0' 0.00",+000000.00`},
		{-0.000001, -0.000001, 0, `N0° 0' 0.00",E0° 0' 0.00",+000000.00`},
		{-0.00001, 0.00001, 0, `S0° 0' 0.04",E0° 0' 0.04",+000000.00`},
		// 59.999" carries into the minute, and 59' 59.999" into the degree.
		{7 + 59.999/3600, 7 + 59.0/60 + 59.999/3600, 0, `N7° 1' 0.00",E8° 0' 0.00",+000000.00`},
		{-(89 + 59.0/60 + 59.996/3600), 179.999999, 0, `S90° 0' 0.00",E180° 0' 0.00",+000000.00`},
		{51.5, -0.5, 125000, `N51° 30' 0.00",W0° 30' 0.00",+125000.00`},
		{51.5, 0.5, -50, `N51° 30' 0.00",E0° 30' 0.00",-000050.00`},
	} {
		if got := pln.WorldPosition(tc.lat, tc.lon, tc.altFt); got != tc.want {
			t.Errorf("%v, %v, %d: %s, want %s", tc.lat, tc.lon, tc.altFt, got, tc.want)
		}
	}
}

// A plan's file is named after its route, without what a Windows file
// name can't hold.
func TestFileBase(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ name, want string }{
		{"Padova - TrevisoS.Angelo", "Padova - TrevisoS.Angelo"},
		{`A/B\C: "D" <E>|F?*`, "A_B_C_ _D_ _E__F__"},
		{"Tab\there", "Tab_here"},
		{"Del\x7fete", "Del_ete"},
		{"CON", "_CON"},
		{"nul.txt", "_nul.txt"},
		{"Com1 . ", "_Com1"},
		{"LPT9 .x", "_LPT9 .x"},
		{"COM10", "COM10"},
		{"COM0", "COM0"},
		{"lpt5", "_lpt5"},
		{"AUX", "_AUX"},
		{"PRN.x", "_PRN.x"},
		{"Constance", "Constance"},
		{"Trailing. . ", "Trailing"},
		{" ", "SkyDemon route"},
		{"...", "SkyDemon route"},
		{"", "SkyDemon route"},
	} {
		if got := pln.FileBase(tc.name); got != tc.want {
			t.Errorf("%q: %q, want %q", tc.name, got, tc.want)
		}
	}

	// Bytes that aren't UTF-8 are cut once cleaned, as U+FFFD.
	if got := pln.FileBase(strings.Repeat("\xff", 300)); len(got) > 231 ||
		!utf8.ValidString(got) {
		t.Errorf("not UTF-8: %d bytes, valid %v", len(got), utf8.ValidString(got))
	}

	// A long name is cut at a character, so that the file's name, a
	// copy's and fileio's new file's fit in 255: 231 bytes at most.
	long := pln.FileBase(strings.Repeat("ä", 200))
	if long != strings.Repeat("ä", 115) {
		t.Errorf("long: %d bytes, %q", len(long), long)
	}

	if got := pln.FileBase(strings.Repeat("a", 300)); got != strings.Repeat("a", 231) {
		t.Errorf("long: %d bytes", len(got))
	}
}

// A plan is saved under its route's name, or, where that holds another
// file, the first free name after it; the same plan again is the file
// that holds it, and no file is ever replaced.
func TestSave(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	save := func(data string, want string) {
		t.Helper()

		got, err := pln.Save(dir, "Route", []byte(data))
		if err != nil || got != want {
			t.Errorf("save %q: %q, %v, want %q", data, got, err, want)
		}
	}

	save("one", "Route.pln")
	save("one", "Route.pln")
	save("two", "Route (2).pln")
	save("one", "Route.pln")
	save("two", "Route (2).pln")

	// A file that can't be read, here a folder, is left alone.
	err := os.Mkdir(filepath.Join(dir, "Route (3).pln"), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	save("three", "Route (4).pln")

	// A later file holding the plan is the one, rather than a free name
	// before it.
	err = os.WriteFile(filepath.Join(dir, "Route (6).pln"), []byte("four"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	save("four", "Route (6).pln")

	for name, want := range map[string]string{
		"Route.pln": "one", "Route (2).pln": "two", "Route (4).pln": "three",
	} {
		b, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil || string(b) != want {
			t.Errorf("%s: %q, %v", name, b, err)
		}
	}
}

// The 99th name is the last tried: without a free name, or a folder,
// nothing is saved, and the error says to delete old plans.
func TestSaveFails(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	for n := 1; n <= 98; n++ {
		name := "Full.pln"
		if n > 1 {
			name = fmt.Sprintf("Full (%d).pln", n)
		}

		err := os.WriteFile(filepath.Join(dir, name), []byte("other"), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	name, err := pln.Save(dir, "Full", []byte("plan"))
	if err != nil || name != "Full (99).pln" {
		t.Errorf("the last name: %q, %v", name, err)
	}

	name, err = pln.Save(dir, "Full", []byte("other plan"))
	if err == nil || !strings.Contains(err.Error(), "delete old plans in "+dir) {
		t.Errorf("saved as %q, %v", name, err)
	}

	_, err = pln.Save(filepath.Join(dir, "missing"), "Route", []byte("plan"))
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("no folder: %v", err)
	}
}
