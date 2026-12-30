package flightplan_test

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"math"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
	"testing/fstest"
	"testing/iotest"
	"unicode/utf16"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// parsePlan is the primary route of a .flightplan, see parsePlanWith.
func parsePlan(r io.Reader) (flightplan.Route, error) { return parsePlanWith(r, nil) }

// parsePlanWith is the primary route of what ParseRoutes reads from r.
func parsePlanWith(r io.Reader, aircraftDir fs.FS) (flightplan.Route, error) {
	routes, _, err := flightplan.ParseRoutes(r, aircraftDir)
	if err != nil {
		return flightplan.Route{}, err
	}

	return routes[0], nil
}

func parseFile(t *testing.T, name string) flightplan.Route {
	t.Helper()

	f, err := os.Open("testdata/" + name)
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = f.Close() }()

	r, err := parsePlan(f)
	if err != nil {
		t.Fatal(err)
	}

	return r
}

// A route that only refers to its aircraft gets it from SkyDemon's folder
// of them, by the name and registration each file holds: a name may end
// in a space, which the file's name doesn't show.
func TestParseAircraft(t *testing.T) {
	t.Parallel()

	held := parseFile(t, "LeipzigHalle - Karlovy Vary.flightplan")

	aircraft, err := os.ReadFile("testdata/Diamond DA40D (D-EXXX).aircraft")
	if err != nil {
		t.Fatal(err)
	}

	other := strings.Replace(string(aircraft), `Registration="D-EXXX"`, `Registration="D-EABC"`, 1)
	dir := fstest.MapFS{
		"Cessna 172N (D-EABC).aircraft":    {Data: []byte(other)},
		"Broken (D-EXXX).aircraft":         {Data: []byte("<Aircraft")},
		"notes.txt":                        {Data: aircraft},
		"Diamond DA40D  (D-EXXX).AIRCRAFT": {Data: aircraft},
	}

	plan, err := os.ReadFile("testdata/Bonn-Hangelar round.flightplan")
	if err != nil {
		t.Fatal(err)
	}

	r, err := parsePlanWith(strings.NewReader(string(plan)), dir)
	if err != nil {
		t.Fatal(err)
	}

	if !r.AircraftReferred || r.AircraftFile != "Diamond DA40D  (D-EXXX).AIRCRAFT" ||
		r.AircraftErr != nil {
		t.Errorf("referred %v, file %q, %v", r.AircraftReferred, r.AircraftFile, r.AircraftErr)
	}

	if r.Aircraft != held.Aircraft || r.Equipment != held.Equipment ||
		r.FuelMass != held.FuelMass || r.FuelUnitKnown != held.FuelUnitKnown ||
		r.FuelShown != held.FuelShown {
		t.Errorf("got %+v %+v %q, want %+v %+v %q",
			r.Aircraft, r.Equipment, r.FuelShown, held.Aircraft, held.Equipment, held.FuelShown)
	}

	if r.Performance == nil || !reflect.DeepEqual(*r.Performance, *held.Performance) {
		t.Errorf("performance %+v, want %+v", r.Performance, held.Performance)
	}

	if !slices.ContainsFunc(r.Loads, func(l route.Load) bool { return l.Fuel }) {
		t.Errorf("no fuel in %+v", r.Loads)
	}

	// Not there, or no folder: the route only refers to it.
	for _, d := range []fs.FS{fstest.MapFS{}, nil} {
		r, err := parsePlanWith(strings.NewReader(string(plan)), d)
		if err != nil || !r.AircraftReferred || r.AircraftFile != "" || r.Performance != nil ||
			r.Aircraft.Type != "" {
			t.Errorf("%v: %+v, %v", d, r, err)
		}
	}

	// A route that holds its aircraft keeps it.
	f, err := os.Open("testdata/LeipzigHalle - Karlovy Vary.flightplan")
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = f.Close() }()

	r, err = parsePlanWith(f,
		fstest.MapFS{"Diamond DA40D (D-EXXX).aircraft": {Data: []byte(other)}})
	if err != nil || r.AircraftReferred || r.AircraftFile != "" || r.Aircraft != held.Aircraft {
		t.Errorf("held: %+v, %v", r, err)
	}
}

// opens counts the files opened of an fs.FS.
type opens struct {
	fs.FS

	n int
}

func (o *opens) Open(name string) (fs.File, error) {
	o.n++

	f, err := o.FS.Open(name)
	if err != nil {
		return nil, fmt.Errorf("open: %w", err)
	}

	return f, nil
}

// The file SkyDemon names after the aircraft is read first, alone; one
// that holds another, or none, makes it look through the others, and a
// file it couldn't read is the error of one not found.
func TestParseAircraftFile(t *testing.T) {
	t.Parallel()

	aircraft, err := os.ReadFile("testdata/Diamond DA40D (D-EXXX).aircraft")
	if err != nil {
		t.Fatal(err)
	}

	plan, err := os.ReadFile("testdata/Bonn-Hangelar round.flightplan")
	if err != nil {
		t.Fatal(err)
	}

	other := []byte(strings.Replace(string(aircraft),
		`Registration="D-EXXX"`, `Registration="D-EABC"`, 1))
	parse := func(dir fs.FS) flightplan.Route {
		t.Helper()

		r, err := parsePlanWith(strings.NewReader(string(plan)), dir)
		if err != nil {
			t.Fatal(err)
		}

		return r
	}

	named := &opens{FS: fstest.MapFS{
		"A (D-EXXX).aircraft":             {Data: aircraft},
		"Diamond DA40D (D-EXXX).aircraft": {Data: aircraft},
	}, n: 0}
	if r := parse(named); r.AircraftFile != "Diamond DA40D (D-EXXX).aircraft" || named.n != 1 {
		t.Errorf("named: %q after %d files", r.AircraftFile, named.n)
	}

	r := parse(fstest.MapFS{
		"Diamond DA40D (D-EXXX).aircraft": {Data: other},
		"Renamed.aircraft":                {Data: aircraft},
	})
	if r.AircraftFile != "Renamed.aircraft" || r.AircraftErr != nil {
		t.Errorf("renamed: %q, %v", r.AircraftFile, r.AircraftErr)
	}

	r = parse(fstest.MapFS{
		"Diamond DA40D (D-EXXX).aircraft": {Data: []byte("<Aircraft")},
		"Cessna 172N (D-EABC).aircraft":   {Data: other},
	})
	if r.AircraftFile != "" || r.AircraftErr == nil ||
		!strings.Contains(r.AircraftErr.Error(), "Diamond DA40D (D-EXXX).aircraft") {
		t.Errorf("unreadable: %q, %v", r.AircraftFile, r.AircraftErr)
	}

	// A file named so but for the case, which Windows opens for the
	// named one, isn't read again: its error is told once.
	r = parse(folding{fstest.MapFS{
		"diamond da40d (d-exxx).aircraft": {Data: []byte("<Aircraft")},
		"cessna 172n (d-eabc).aircraft":   {Data: other},
	}})
	if r.AircraftFile != "" || r.AircraftErr == nil ||
		strings.Count(strings.ToLower(r.AircraftErr.Error()), "(d-exxx).aircraft") != 1 {
		t.Errorf("another case: %q, %v", r.AircraftFile, r.AircraftErr)
	}

	// Without a file named so, e.g. elsewhere than on Windows, one named
	// so but for the case is read.
	r = parse(fstest.MapFS{"diamond da40d (d-exxx).aircraft": {Data: aircraft}})
	if r.AircraftFile != "diamond da40d (d-exxx).aircraft" || r.AircraftErr != nil {
		t.Errorf("another case, not opened: %q, %v", r.AircraftFile, r.AircraftErr)
	}

	// Found in another file, what failed of the named one is moot, e.g.
	// a name Windows refuses, as one with a colon.
	r = parse(refusing{MapFS: fstest.MapFS{"Renamed.aircraft": {Data: aircraft}}})
	if r.AircraftFile != "Renamed.aircraft" || r.AircraftErr != nil {
		t.Errorf("named one refused: %q, %v", r.AircraftFile, r.AircraftErr)
	}

	// Found nowhere, the named one refused is no failure to read it: the
	// aircraft is only missing.
	r = parse(refusing{MapFS: fstest.MapFS{"Cessna 172N (D-EABC).aircraft": {Data: other}}})
	if r.AircraftFile != "" || r.AircraftErr != nil {
		t.Errorf("refused, found nowhere: %q, %v", r.AircraftFile, r.AircraftErr)
	}
}

// An aircraft whose name has a character Windows refuses in a file's
// name, which SkyDemon then can't have saved it under, isn't looked for
// under that name: found elsewhere, it is read from there, else it is
// only missing.
func TestParseAircraftNameWindowsRefuses(t *testing.T) {
	t.Parallel()

	aircraft, err := os.ReadFile("testdata/Diamond DA40D (D-EXXX).aircraft")
	if err != nil {
		t.Fatal(err)
	}

	plan, err := os.ReadFile("testdata/Bonn-Hangelar round.flightplan")
	if err != nil {
		t.Fatal(err)
	}

	starred := func(b []byte) []byte {
		return []byte(strings.ReplaceAll(string(b),
			`Name="Diamond DA40D"`, `Name="Diamond DA40D*"`))
	}

	for _, tc := range []struct {
		name  string
		files fstest.MapFS
		want  string
		opens int
	}{
		// The folder, then the file.
		{"elsewhere", fstest.MapFS{"Renamed.aircraft": {Data: starred(aircraft)}}, "Renamed.aircraft", 2},
		// The folder alone.
		{"nowhere", fstest.MapFS{}, "", 1},
	} {
		dir := &opens{FS: tc.files, n: 0}

		r, err := parsePlanWith(strings.NewReader(string(starred(plan))), dir)
		if err != nil || r.Aircraft.Name != "Diamond DA40D*" || r.AircraftFile != tc.want ||
			r.AircraftErr != nil || dir.n != tc.opens {
			t.Errorf("%s: aircraft %q in %q, %v, %d files opened, %v",
				tc.name, r.Aircraft.Name, r.AircraftFile, r.AircraftErr, dir.n, err)
		}
	}
}

// A route and an aircraft declared in Windows-1252 or ISO-8859-1, as
// hand-edited files may be, read as such.
func TestParseSingleByteEncodings(t *testing.T) {
	t.Parallel()

	aircraft, err := os.ReadFile("testdata/Diamond DA40D (D-EXXX).aircraft")
	if err != nil {
		t.Fatal(err)
	}

	plan, err := os.ReadFile("testdata/Bonn-Hangelar round.flightplan")
	if err != nil {
		t.Fatal(err)
	}

	// In both, ü is the byte 0xFC.
	latin1 := strings.Replace(strings.TrimPrefix(string(aircraft), "\uFEFF"),
		`encoding="utf-8"`, `encoding="ISO-8859-1"`, 1)
	latin1 = strings.ReplaceAll(latin1, `Name="Diamond DA40D"`, "Name=\"M\xFCller DA40D\"")
	cp1252 := strings.Replace(string(plan), `encoding="utf-8"`, `encoding="windows-1252"`, 1)
	cp1252 = strings.ReplaceAll(cp1252, `Name="Diamond DA40D"`, "Name=\"M\xFCller DA40D\"")

	r, err := parsePlanWith(strings.NewReader(cp1252), fstest.MapFS{
		"Müller DA40D (D-EXXX).aircraft": {Data: []byte(latin1)},
	})
	if err != nil || r.Aircraft.Name != "Müller DA40D" || r.AircraftErr != nil ||
		r.AircraftFile != "Müller DA40D (D-EXXX).aircraft" || r.Performance == nil {
		t.Errorf("%+v, %v", r, err)
	}

	// Saying UTF-8, or nothing, but not UTF-8, e.g. edited by hand: read
	// as Windows-1252.
	undeclared := strings.ReplaceAll(string(plan),
		`Name="Diamond DA40D"`, "Name=\"M\xFCller DA40D\"")
	raw := strings.ReplaceAll(strings.TrimPrefix(string(aircraft), "\uFEFF"),
		`Name="Diamond DA40D"`, "Name=\"M\xFCller DA40D\"")
	raw = strings.Replace(raw, `<?xml version="1.0" encoding="utf-8"?>`, "", 1)

	r, err = parsePlanWith(strings.NewReader(undeclared), fstest.MapFS{
		"Müller DA40D (D-EXXX).aircraft": {Data: []byte(raw)},
	})
	if err != nil || r.Aircraft.Name != "Müller DA40D" || r.AircraftErr != nil ||
		r.AircraftFile != "Müller DA40D (D-EXXX).aircraft" || r.Performance == nil {
		t.Errorf("undeclared: %+v, %v", r, err)
	}
}

// refusing is an fs.FS that refuses to open .aircraft files not in it, as
// Windows does a name it doesn't allow, rather than not finding them.
type refusing struct{ fstest.MapFS }

func (r refusing) Open(name string) (fs.File, error) {
	if _, ok := r.MapFS[name]; !ok && strings.HasSuffix(name, ".aircraft") {
		return nil, &fs.PathError{Op: "open", Path: name, Err: fs.ErrInvalid}
	}

	f, err := r.MapFS.Open(name)
	if err != nil {
		return nil, fmt.Errorf("open: %w", err)
	}

	return f, nil
}

// folding is an fs.FS of files named in lower case that opens a name in
// any case, as Windows does.
type folding struct{ files fstest.MapFS }

func (f folding) Open(name string) (fs.File, error) {
	file, err := f.files.Open(strings.ToLower(name))
	if err != nil {
		return nil, fmt.Errorf("open: %w", err)
	}

	return file, nil
}

// An aircraft's file may be newer than the route: a tank renamed since
// is told by its name, as for an aircraft not found.
func TestParseAircraftRenamedTank(t *testing.T) {
	t.Parallel()

	aircraft, err := os.ReadFile("testdata/Diamond DA40D (D-EXXX).aircraft")
	if err != nil {
		t.Fatal(err)
	}

	plan, err := os.ReadFile("testdata/Bonn-Hangelar round.flightplan")
	if err != nil {
		t.Fatal(err)
	}

	renamed := strings.Replace(string(plan), `Name="Main Fuel Tank"`, `Name="Main Tank"`, 1)
	if renamed == string(plan) {
		t.Fatal("no main tank in the route")
	}

	r, err := parsePlanWith(strings.NewReader(renamed),
		fstest.MapFS{"Diamond DA40D (D-EXXX).aircraft": {Data: aircraft}})
	if err != nil || r.AircraftFile == "" {
		t.Fatal(r.AircraftFile, err)
	}

	for _, l := range r.Loads {
		if want := strings.Contains(l.Name, "Tank"); l.Fuel != want {
			t.Errorf("%s: fuel %v, want %v", l.Name, l.Fuel, want)
		}
	}
}

// A loading point the aircraft has for payload is none for fuel, whatever
// its name: also of an aircraft without a tank, e.g. a glider.
func TestParsePayloadNamedTank(t *testing.T) {
	t.Parallel()

	read := func(name string) string {
		b, err := os.ReadFile("testdata/" + name)
		if err != nil {
			t.Fatal(err)
		}

		renamed := strings.ReplaceAll(string(b), `Name="Baggage"`, `Name="TKS Tank"`)
		if renamed == string(b) {
			t.Fatal("no baggage in " + name)
		}

		return renamed
	}

	const file = "Diamond DA40D (D-EXXX).aircraft"

	r, err := parsePlanWith(strings.NewReader(read("Bonn-Hangelar round.flightplan")),
		fstest.MapFS{file: {Data: []byte(read(file))}})
	if err != nil || r.AircraftFile == "" {
		t.Fatal(r.AircraftFile, err)
	}

	fuel := map[string]bool{}
	for _, l := range r.Loads {
		fuel[l.Name] = l.Fuel
	}

	if tks, ok := fuel["TKS Tank"]; !ok || tks || !fuel["Main Fuel Tank"] {
		t.Errorf("loads %+v", r.Loads)
	}

	r, err = parsePlanWith(strings.NewReader(`<DivelementsFlightPlanner>`+
		`<Aircraft Name="Glider" Registration="D-0000"><LoadingPoints>`+
		`<LoadingPoint Name="Pilot" /><LoadingPoint Name="Water ballast tank" />`+
		`</LoadingPoints></Aircraft><PrimaryRoute Start="N450000.00 E0110000.00">`+
		`<RhumbLineRoute To="N460000.00 E0110000.00" /><WeightBalance>`+
		`<LoadingPoint Name="Pilot" Weight="80.00" />`+
		`<LoadingPoint Name="Water ballast tank" Weight="100.00" />`+
		`</WeightBalance></PrimaryRoute></DivelementsFlightPlanner>`), nil)
	if err != nil || len(r.Loads) != 2 || r.Loads[0].Fuel || r.Loads[1].Fuel {
		t.Errorf("no tank: %+v, %v", r.Loads, err)
	}
}

// A seat of a tank's name isn't one: places of one name are told apart by
// their order, which the route has them in too, also where an amount between
// them can't be read. One more of the name than the aircraft has is as the
// last.
func TestParseSeatNamedAsTank(t *testing.T) {
	t.Parallel()

	r, err := parsePlan(strings.NewReader(`<DivelementsFlightPlanner>` +
		`<Aircraft Name="X" Registration="D-EXXX"><LoadingPoints>` +
		`<FuelLoadingPoint Name="Left" /><FuelLoadingPoint Name="Right" />` +
		`<LoadingPoint Name="Rear" /><LoadingPoint Name="Left" />` +
		`<LoadingPoint Name="Right" /><FuelLoadingPoint Name="Rear" />` +
		`</LoadingPoints></Aircraft><PrimaryRoute Start="N450000.00 E0110000.00">` +
		`<RhumbLineRoute To="N460000.00 E0110000.00" /><WeightBalance>` +
		`<LoadingPoint Name="Left" Weight="74" /><LoadingPoint Name="Right" Weight="-1" />` +
		`<LoadingPoint Name="Rear" Weight="60" /><LoadingPoint Name="Left" Weight="70" />` +
		`<LoadingPoint Name="Right" Weight="65" /><LoadingPoint Name="Rear" Weight="20" />` +
		`<LoadingPoint Name="Left" Weight="5" />` +
		`</WeightBalance></PrimaryRoute></DivelementsFlightPlanner>`))
	if err != nil {
		t.Fatal(err)
	}

	if !slices.Equal(r.Loads, []route.Load{
		{Name: "Left", Fuel: true, Amount: 74},
		{Name: "Rear", Fuel: false, Amount: 60},
		{Name: "Left", Fuel: false, Amount: 70},
		{Name: "Right", Fuel: false, Amount: 65},
		{Name: "Rear", Fuel: true, Amount: 20},
		{Name: "Left", Fuel: false, Amount: 5},
	}) {
		t.Errorf("%+v", r.Loads)
	}
}

func near(a, b float64) bool { return math.Abs(a-b) < 1e-6 }

func TestParse(t *testing.T) {
	t.Parallel()

	r := parseFile(t, "LeipzigHalle - Holzdorf.flightplan")

	want := []flightplan.Point{
		{Lat: 51 + 25.0/60 + 26.35/3600, Lon: 12 + 14.0/60 + 11.0/3600, Aerodrome: true}, // EDDP
		{Lat: 51 + 32.0/60 + 36.0/3600, Lon: 12 + 11.0/60 + 36.0/3600, Aerodrome: false}, // N1
		{Lat: 51 + 49.0/60 + 56.0/3600, Lon: 12 + 11.0/60 + 9.0/3600, Aerodrome: true},   // EDAD
		{Lat: 52 + 12.0/60 + 14.0/3600, Lon: 13 + 9.0/60 + 36.0/3600, Aerodrome: true},   // EDAZ
		{Lat: 51 + 46.0/60 + 4.0/3600, Lon: 13 + 10.0/60 + 3.0/3600, Aerodrome: true},    // ETSH
	}

	if len(r.Points) != len(want) || r.LevelFt != 2000 || !r.VFR {
		t.Fatalf("got %+v", r)
	}

	for i, p := range r.Points {
		w := want[i]
		if !near(p.Lat, w.Lat) || !near(p.Lon, w.Lon) || p.Aerodrome != w.Aerodrome {
			t.Errorf("point %d: %+v, want %+v", i, p, want[i])
		}
	}
}

// A leg's level is its own where set, else the route's: Holzdorf has none of
// its own, Maastricht 1500 to the first point, the route's 2000 to the
// second, then 1300, Karlovy Vary climbs over aerodromes on the way, and
// Zwickau has 3000 to the first town, the route's for a reporting point
// at MSL and reaches 3500 only at the town after it.
func TestParseLegLevels(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		file   string
		levels []int
		atEnd  []int // the points whose leg reaches its level only there
	}{
		{
			file:   "LeipzigHalle - Holzdorf.flightplan",
			levels: []int{0, 2000, 2000, 2000, 2000},
		},
		{
			file:   "Moenchengladbach - MAASTRICHTMaastricht Aachen.flightplan",
			levels: []int{0, 1500, 2000, 1300, 1300, 1300, 1300, 1300, 1300},
			atEnd:  []int{2, 4, 5, 6, 7, 8},
		},
		{
			file:   "LeipzigHalle - Karlovy Vary.flightplan",
			levels: []int{0, 2000, 2000, 2300, 2900, 4300},
		},
		{
			file:   "Plauen - Zwickau.flightplan",
			levels: []int{0, 3000, 2000, 3500, 2000},
			atEnd:  []int{3},
		},
	} {
		t.Run(tc.file, func(t *testing.T) {
			t.Parallel()

			r := parseFile(t, tc.file)

			levels := make([]int, 0, len(r.Points))
			atEnd := []int(nil)

			for i, p := range r.Points {
				levels = append(levels, p.LevelFt)
				if p.LevelAtEnd {
					atEnd = append(atEnd, i)
				}
			}

			if !slices.Equal(levels, tc.levels) || !slices.Equal(atEnd, tc.atEnd) {
				t.Errorf("levels %v at end %v, want %v at end %v",
					levels, atEnd, tc.levels, tc.atEnd)
			}

			if r.LevelFt != 2000 || !r.Points[0].Aerodrome || !r.Points[len(r.Points)-1].Aerodrome {
				t.Errorf("route %+v", r)
			}
		})
	}
}

// As saved on the PC: CRLF, the aircraft only referenced, no points between.
// The aircraft and the weight and balance come with the route: fuel is told
// apart by the aircraft's tanks.
func TestParseLoads(t *testing.T) {
	t.Parallel()

	r := parseFile(t, "LeipzigHalle - Karlovy Vary.flightplan")

	wantAircraft := route.Aircraft{Name: "Diamond DA40D", Registration: "D-EXXX", Type: "DA40"}
	want := []route.Load{
		{Name: "Main Fuel Tank", Fuel: true, Amount: 74},
		{Name: "Pilot", Fuel: false, Amount: 80},
		{Name: "Front Passenger", Fuel: false, Amount: 0},
		{Name: "Row 1 Left", Fuel: false, Amount: 0},
		{Name: "Row 1 Right", Fuel: false, Amount: 0},
		{Name: "Baggage", Fuel: false, Amount: 12.5},
		{Name: "Auxiliary Fuel Tank", Fuel: true, Amount: 74},
	}

	if r.Aircraft != wantAircraft || r.CruiseProfile != "55 %" || r.FuelMass || !r.FuelUnitKnown ||
		r.FuelShown != "USG" || !slices.Equal(r.Loads, want) {
		t.Errorf("aircraft %+v, profile %q, fuel mass %v, known %v, shown %q, loads %+v",
			r.Aircraft, r.CruiseProfile, r.FuelMass, r.FuelUnitKnown, r.FuelShown, r.Loads)
	}

	// Referred to by name only: its tanks are known by their names.
	r = parseFile(t, "Moenchengladbach - MAASTRICHTMaastricht Aachen.flightplan")

	for i := range want {
		want[i].Amount = 0
	}

	if r.Aircraft != (route.Aircraft{Name: "Diamond DA40D", Registration: "D-EXXX", Type: ""}) ||
		!slices.Equal(r.Loads, want) {
		t.Errorf("aircraft %+v, loads %+v", r.Aircraft, r.Loads)
	}
}

// Each tank's fuel is its loading point's own, in the profile's order
// among the seats: the route's PlannedFuel, the first tank's only, isn't
// the fuel planned.
func TestParseLoadsEachTank(t *testing.T) {
	t.Parallel()

	r, err := parsePlan(strings.NewReader(`<DivelementsFlightPlanner>` +
		`<Aircraft Name="X"><LoadingPoints>` +
		`<FuelLoadingPoint Name="Main Tanks" Capacity="302.83" Unusable="22.71" />` +
		`<LoadingPoint Name="Pilot" /><LoadingPoint Name="Copilot" />` +
		`<FuelLoadingPoint Name="Tip Tanks" Capacity="113.56" />` +
		`<LoadingPoint Name="Baggage" /></LoadingPoints></Aircraft>` +
		`<PrimaryRoute Start="N450000.00 E0110000.00" StartType="Aerodrome" PlannedFuel="264.980000">` +
		`<RhumbLineRoute To="N451000.00 E0110000.00" ToType="Aerodrome" />` +
		`<WeightBalance><LoadingPoint Name="Main Tanks" Weight="264.98" />` +
		`<LoadingPoint Name="Pilot" Weight="80" /><LoadingPoint Name="Copilot" Weight="70" />` +
		`<LoadingPoint Name="Tip Tanks" Weight="68.14" /><LoadingPoint Name="Baggage" Weight="10" />` +
		`</WeightBalance></PrimaryRoute></DivelementsFlightPlanner>`))
	if err != nil {
		t.Fatal(err)
	}

	want := []route.Load{
		{Name: "Main Tanks", Fuel: true, Amount: 264.98},
		{Name: "Pilot", Fuel: false, Amount: 80},
		{Name: "Copilot", Fuel: false, Amount: 70},
		{Name: "Tip Tanks", Fuel: true, Amount: 68.14},
		{Name: "Baggage", Fuel: false, Amount: 10},
	}
	if !slices.Equal(r.Loads, want) || !near(r.Fuel(), 333.12) {
		t.Errorf("loads %+v, fuel %v", r.Loads, r.Fuel())
	}
}

// The aircraft's masses and fuel capacity come with it, for the EFB app's
// check against the sim's: the envelope's highest mass only of an envelope
// known to hold its masses so, the unusable fuel no more than a tank holds,
// where that is known, and the fuel's density where known.
func TestParseProfile(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, aircraft string
		want           *route.Profile
	}{
		{name: "no aircraft", aircraft: "", want: nil},
		{
			name: "full",
			aircraft: `<Aircraft Name="X" EmptyWeight="795.5" MaximumWeight="1200" FuelType="Avgas"` +
				` EnvelopeType="DatumDistance"` +
				` Envelope="2400.00,780.0,2400.00,980.0,2460.00,1280.0,2550.00,1280.0,2550.00,780.0">` +
				`<LoadingPoints><FuelLoadingPoint Name="Left" Capacity="77" Unusable="3" />` +
				`<LoadingPoint Name="Pilot" /><FuelLoadingPoint Name="Right" Capacity="50" />` +
				`</LoadingPoints></Aircraft>`,
			want: &route.Profile{
				EmptyKg: 795.5, MaxKg: 1200, EnvelopeMaxKg: 1280, FuelCapacity: 127, FuelUnusable: 3,
				FuelKgPerL: 0.7185,
			},
		},
		{
			name: "none given",
			aircraft: `<Aircraft Name="X" EmptyWeight="x" MaximumWeight="-1"` +
				` EnvelopeType="DatumDistance" Envelope="">` +
				`<LoadingPoints><FuelLoadingPoint Name="Fuel" Capacity="NaN" Unusable="5" />` +
				`</LoadingPoints></Aircraft>`,
			want: &route.Profile{FuelUnusable: 5},
		},
		{
			name: "a tank of no known capacity, one of less than its unusable fuel",
			aircraft: `<Aircraft Name="X"><LoadingPoints>` +
				`<FuelLoadingPoint Name="Left" Capacity="0.00" Unusable="3" />` +
				`<FuelLoadingPoint Name="Mid" Unusable="1" />` +
				`<FuelLoadingPoint Name="Right" Capacity="2" Unusable="3" />` +
				`</LoadingPoints></Aircraft>`,
			want: &route.Profile{FuelCapacity: 0, FuelUnusable: 6},
		},
		{
			name:     "a holding time and a final reserve",
			aircraft: `<Aircraft Name="X" HoldingMinutes="15" FinalReserveMinutes="30" />`,
			want:     &route.Profile{ReserveMin: 45},
		},
		{
			name:     "a final reserve, and a holding time that is none",
			aircraft: `<Aircraft Name="X" HoldingMinutes="-5" FinalReserveMinutes="60" />`,
			want:     &route.Profile{ReserveMin: 60},
		},
		{
			name:     "diesel",
			aircraft: `<Aircraft Name="X" FuelType="MoDiesel" />`,
			want:     &route.Profile{FuelKgPerL: 0.84},
		},
		{
			name:     "jet fuel",
			aircraft: `<Aircraft Name="X" FuelType="JetA" />`,
			want:     &route.Profile{FuelKgPerL: 0.80},
		},
		{
			name:     "mogas",
			aircraft: `<Aircraft Name="X" FuelType="Mogas" />`,
			want:     &route.Profile{FuelKgPerL: 0.72},
		},
		{
			name:     "avgas of a grade",
			aircraft: `<Aircraft Name="X" FuelType="AvGas100LL" />`,
			want:     &route.Profile{FuelKgPerL: 0.7185},
		},
		{
			name:     "a fuel of no known density",
			aircraft: `<Aircraft Name="X" FuelType="Electric" />`,
			want:     &route.Profile{},
		},
		{
			name: "another envelope type",
			aircraft: `<Aircraft Name="X" EnvelopeType="Moment"` +
				` Envelope="1872000,780.0,2829000,1150.0" />`,
			want: &route.Profile{},
		},
		{
			name: "an envelope's mass missing",
			aircraft: `<Aircraft Name="X" EnvelopeType="DatumDistance"` +
				` Envelope="2400.00,780.0,2550.00" />`,
			want: &route.Profile{},
		},
		{
			name: "a bad mass",
			aircraft: `<Aircraft Name="X" EnvelopeType="datumdistance"` +
				` Envelope="2400.00,x,2550.00,1150.0,2500,1e9" />`,
			want: &route.Profile{EnvelopeMaxKg: 1150},
		},
		{
			name: "a bad arm, and one ahead of the datum",
			aircraft: `<Aircraft Name="X" EnvelopeType="DatumDistance"` +
				` Envelope="x,1200,-2550.00,1150.0" />`,
			want: &route.Profile{EnvelopeMaxKg: 1200},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			r, err := parsePlan(strings.NewReader(`<DivelementsFlightPlanner>` +
				tc.aircraft +
				`<PrimaryRoute Start="N450000.00 E0110000.00" StartType="Aerodrome">` +
				`<RhumbLineRoute To="N451000.00 E0110000.00" ToType="Aerodrome" />` +
				`</PrimaryRoute></DivelementsFlightPlanner>`))
			if err != nil {
				t.Fatal(err)
			}

			if !reflect.DeepEqual(r.Profile, tc.want) {
				t.Errorf("profile %+v, want %+v", r.Profile, tc.want)
			}
		})
	}
}

// The aircraft's performance comes with the cruise profile the route is
// planned with.
func TestParsePerformance(t *testing.T) {
	t.Parallel()

	r := parseFile(t, "LeipzigHalle - Karlovy Vary.flightplan")
	p := r.Performance

	if p == nil {
		t.Fatal("no performance")
	}

	if p.Cruise != "55 %" || !p.TrueAirspeed || len(p.Entries) != 17 ||
		p.Entries[1] != (route.CruiseEntry{LevelFt: 2000, Kt: 108, Burn: 13.8}) ||
		p.Entries[16] != (route.CruiseEntry{LevelFt: 16400, Kt: 119, Burn: 13.8}) {
		t.Errorf("cruise %+v", p)
	}

	if p.ClimbFpm != 560 || p.ClimbFpmCeiling != 109 || p.ClimbKIAS != 73 ||
		p.ClimbBurn != 29.1 || p.ClimbBurnCeiling != 29.1 ||
		p.DescentFpm != 700 || p.DescentKIAS != 115 || p.DescentBurn != 13.6 ||
		p.CeilingFt != 16400 || p.TaxiFuel != 8 {
		t.Errorf("climb, descent %+v", p)
	}

	// A ceiling beyond any aircraft's, or of no number, is none, an entry
	// at such a level left out.
	for _, huge := range []string{
		"1e300", "1e999", "-1e999", "-5", "99901", "Inf", "NaN", "", "high", "2000 ft",
	} {
		r, err := parsePlan(strings.NewReader(`<DivelementsFlightPlanner>` +
			`<Aircraft Name="X" ServiceCeiling="` + huge + `"><CruiseProfiles>` +
			`<CruiseProfile Name="Eco"><Entry Level="` + huge + `" Airspeed="100" />` +
			`<Entry Level="2000" Airspeed="108" FuelBurn="13.8" /></CruiseProfile>` +
			`</CruiseProfiles></Aircraft>` +
			`<PrimaryRoute Start="N450000.00 E0110000.00" CruiseProfile="Eco">` +
			`<RhumbLineRoute To="N451000.00 E0110000.00" /></PrimaryRoute>` +
			`</DivelementsFlightPlanner>`))
		if err != nil {
			t.Fatal(err)
		}

		if p := r.Performance; p == nil || p.CeilingFt != 0 || !slices.Equal(p.Entries,
			[]route.CruiseEntry{{LevelFt: 2000, Kt: 108, Burn: 13.8}}) {
			t.Errorf("%s: %+v", huge, p)
		}
	}

	// Referred to by name only: none.
	r = parseFile(t, "Moenchengladbach - MAASTRICHTMaastricht Aachen.flightplan")
	if r.Performance != nil {
		t.Errorf("performance %+v", r.Performance)
	}

	// A profile without entries is one; one not found, or none named, is
	// the first instead, flagged, and without any profile there is none.
	for _, tc := range []struct {
		profile, profiles, cruise string
		want                      []route.CruiseEntry
		missing                   bool
	}{
		{"Eco", eco + fast, "Eco", []route.CruiseEntry{{LevelFt: 0, Kt: 100, Burn: 20}}, false},
		{"Gone", eco + fast, "Eco", []route.CruiseEntry{{LevelFt: 0, Kt: 100, Burn: 20}}, true},
		{"Gone", fast, "Fast", []route.CruiseEntry{{LevelFt: 0, Kt: 120, Burn: 30}}, true},
		{"Gone", "", "", nil, true},
		{"", eco, "Eco", []route.CruiseEntry{{LevelFt: 0, Kt: 100, Burn: 20}}, true},
	} {
		r, err := parsePlan(strings.NewReader(`<DivelementsFlightPlanner>` +
			`<Aircraft Name="X"><CruiseProfiles>` + tc.profiles +
			`</CruiseProfiles></Aircraft>` +
			`<PrimaryRoute Start="N450000.00 E0110000.00" CruiseProfile="` + tc.profile + `">` +
			`<RhumbLineRoute To="N451000.00 E0110000.00" /></PrimaryRoute>` +
			`</DivelementsFlightPlanner>`))
		if err != nil {
			t.Fatal(err)
		}

		if p := r.Performance; p == nil || p.TrueAirspeed || p.Cruise != tc.cruise ||
			p.CruiseMissing != tc.missing || !slices.Equal(p.Entries, tc.want) {
			t.Errorf("%q of %q: %+v", tc.profile, tc.profiles, r.Performance)
		}
	}
}

// The aircraft's other cruise profiles come with the one planned with, in the
// aircraft's order, but for those without a name or a burn.
func TestParsePerformanceOthers(t *testing.T) {
	t.Parallel()

	const (
		nameless = `<CruiseProfile Name="" Airspeed="90" FuelBurn="15" />`
		burnless = `<CruiseProfile Name="Glide" Airspeed="60" />`
		truly    = `<CruiseProfile Name="75 %" AirspeedType="True" Airspeed="130" FuelBurn="40">` +
			`<Entry Level="4000" Airspeed="134" FuelBurn="41" />` +
			`<Entry Level="2000" Airspeed="131" FuelBurn="40" /></CruiseProfile>`
	)

	slow := route.CruiseProfile{
		Cruise: "Eco", Entries: []route.CruiseEntry{{LevelFt: 0, Kt: 100, Burn: 20}},
	}
	quick := route.CruiseProfile{
		Cruise: "Fast", Entries: []route.CruiseEntry{{LevelFt: 0, Kt: 120, Burn: 30}},
	}
	trueOne := route.CruiseProfile{
		Cruise: "75 %", TrueAirspeed: true, Entries: []route.CruiseEntry{
			{LevelFt: 2000, Kt: 131, Burn: 40}, {LevelFt: 4000, Kt: 134, Burn: 41},
		},
	}
	all := eco + fast + nameless + burnless + truly

	for _, tc := range []struct {
		profile, profiles string
		want              []route.CruiseProfile
	}{
		{"Fast", all, []route.CruiseProfile{slow, trueOne}},
		{"75 %", all, []route.CruiseProfile{slow, quick}},
		// The first is flown for one gone.
		{"Gone", all, []route.CruiseProfile{quick, trueOne}},
		{"Eco", eco, nil},
		// Nor one of the same name.
		{"Eco", eco + eco + fast, []route.CruiseProfile{quick}},
		{"Eco", "", nil},
		{"Eco", eco + strings.Repeat(fast, 20), slices.Repeat([]route.CruiseProfile{quick}, 12)},
	} {
		r, err := parsePlan(strings.NewReader(`<DivelementsFlightPlanner>` +
			`<Aircraft Name="X"><CruiseProfiles>` + tc.profiles +
			`</CruiseProfiles></Aircraft>` +
			`<PrimaryRoute Start="N450000.00 E0110000.00" CruiseProfile="` + tc.profile + `">` +
			`<RhumbLineRoute To="N451000.00 E0110000.00" /></PrimaryRoute>` +
			`</DivelementsFlightPlanner>`))
		if err != nil {
			t.Fatal(err)
		}

		if got := r.Performance.Others; !reflect.DeepEqual(got, tc.want) {
			t.Errorf("%q: %+v, want %+v", tc.profile, got, tc.want)
		}
	}
}

// The cruise profile's entries come by level, whatever their order in the
// file.
func TestParsePerformanceByLevel(t *testing.T) {
	t.Parallel()

	r, err := parsePlan(strings.NewReader(`<DivelementsFlightPlanner>` +
		`<Aircraft Name="X"><CruiseProfiles><CruiseProfile Name="Eco">` +
		`<Entry Level="4000" Airspeed="120" FuelBurn="30" />` +
		`<Entry Level="2000" Airspeed="100" FuelBurn="20" /></CruiseProfile>` +
		`</CruiseProfiles></Aircraft>` +
		`<PrimaryRoute Start="N450000.00 E0110000.00" CruiseProfile="Eco">` +
		`<RhumbLineRoute To="N451000.00 E0110000.00" /></PrimaryRoute>` +
		`</DivelementsFlightPlanner>`))
	if err != nil {
		t.Fatal(err)
	}

	if p := r.Performance; p == nil || !slices.Equal(p.Entries, []route.CruiseEntry{
		{LevelFt: 2000, Kt: 100, Burn: 20}, {LevelFt: 4000, Kt: 120, Burn: 30},
	}) {
		t.Errorf("entries %+v", p)
	}
}

// Cruise profiles for TestParsePerformance.
const (
	eco  = `<CruiseProfile Name="Eco" AirspeedType="Indicated" Airspeed="100" FuelBurn="20" />`
	fast = `<CruiseProfile Name="Fast" Airspeed="120" FuelBurn="30" />`
)

// Without the aircraft a tank is one named so, in a few languages; fuel by
// mass is told, and whether the unit is known at all; a weight that isn't
// one is left out.
func TestParseLoadsWithoutAircraft(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, aircraft string
		mass, known    bool
		want           []route.Load
	}{
		{
			name: "none",
			want: []route.Load{
				{Name: "Fuel", Fuel: true, Amount: 50},
				{Name: "Pilot", Fuel: false, Amount: 70.5},
				{Name: "Left Tank", Fuel: true, Amount: 30},
				{Name: "Kraftstoff", Fuel: true, Amount: 20},
			},
		},
		{
			name:     "aircraft without tanks",
			aircraft: `<Aircraft Name="X"><LoadingPoints><LoadingPoint Name="Pilot" /></LoadingPoints></Aircraft>`,
			want: []route.Load{
				{Name: "Fuel", Fuel: true, Amount: 50},
				{Name: "Pilot", Fuel: false, Amount: 70.5},
				{Name: "Left Tank", Fuel: true, Amount: 30},
				{Name: "Kraftstoff", Fuel: true, Amount: 20},
			},
		},
		{
			name: "by mass",
			aircraft: `<Aircraft Name="X" FuelMeasurementType="Mass"><LoadingPoints>` +
				`<FuelLoadingPoint Name="Fuel" /><LoadingPoint Name="Pilot" />` +
				`</LoadingPoints></Aircraft>`,
			mass:  true,
			known: true,
			// The aircraft's tanks tell, not the names.
			want: []route.Load{
				{Name: "Fuel", Fuel: true, Amount: 50},
				{Name: "Pilot", Fuel: false, Amount: 70.5},
				{Name: "Left Tank", Fuel: false, Amount: 30},
				{Name: "Kraftstoff", Fuel: false, Amount: 20},
			},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			r, err := parsePlan(strings.NewReader(`<DivelementsFlightPlanner>` +
				tc.aircraft +
				`<PrimaryRoute Start="N450000.00 E0110000.00" StartType="Aerodrome">` +
				`<RhumbLineRoute To="N451000.00 E0110000.00" ToType="Aerodrome" />` +
				`<WeightBalance><LoadingPoint Name="Fuel" Weight="50" />` +
				`<LoadingPoint Name="Pilot" Weight=" 70.5 " /><LoadingPoint Name="Bad" Weight="x" />` +
				`<LoadingPoint Name="Negative" Weight="-1" /><LoadingPoint Name="NaN" Weight="NaN" />` +
				`<LoadingPoint Name="Inf" Weight="+Inf" /><LoadingPoint Name="Left Tank" Weight="30" />` +
				`<LoadingPoint Name="Kraftstoff" Weight="20" /></WeightBalance>` +
				`</PrimaryRoute></DivelementsFlightPlanner>`))
			if err != nil {
				t.Fatal(err)
			}

			if r.FuelMass != tc.mass || r.FuelUnitKnown != tc.known ||
				!slices.Equal(r.Loads, tc.want) || len(r.Points) != 2 {
				t.Errorf("fuel mass %v, known %v, loads %+v, points %d",
					r.FuelMass, r.FuelUnitKnown, r.Loads, len(r.Points))
			}
		})
	}
}

// The fuel is shown in the unit the aircraft names for how it measures
// its fuel, litres or kg for one not known, or without the aircraft; the
// amounts stay as saved, in litres or kg.
func TestParseFuelShown(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, attrs, want string
	}{
		{name: "no aircraft", want: "L"},
		{
			name:  "US gallons",
			attrs: `FuelMeasurementType="Volume" FuelMeasurementVolumeType="USGallons"`,
			want:  "USG",
		},
		{
			name:  "imperial gallons",
			attrs: `FuelMeasurementType="Volume" FuelMeasurementVolumeType="ImperialGallons"`,
			want:  "IG",
		},
		{
			name:  "litres",
			attrs: `FuelMeasurementType="Volume" FuelMeasurementVolumeType="Litres"`,
			want:  "L",
		},
		{
			name:  "volume of no known unit",
			attrs: `FuelMeasurementType="Volume" FuelMeasurementVolumeType="Barrels"`,
			want:  "L",
		},
		{
			name: "volume, the mass's unit pounds",
			attrs: `FuelMeasurementType="Volume" FuelMeasurementVolumeType="usgallons" ` +
				`FuelMeasurementMassType="Pounds"`,
			want: "USG",
		},
		// Without saying how it measures its fuel, the fuel is taken as
		// litres: shown so, whatever its units.
		{
			name:  "no measurement type",
			attrs: `FuelMeasurementVolumeType="USGallons" FuelMeasurementMassType="Pounds"`,
			want:  "L",
		},
		{
			name:  "measurement type not known",
			attrs: `FuelMeasurementType="Weight" FuelMeasurementVolumeType="USGallons"`,
			want:  "L",
		},
		{
			name:  "kg",
			attrs: `FuelMeasurementType="Mass" FuelMeasurementMassType="Kilograms"`,
			want:  "kg",
		},
		{
			name: "pounds",
			attrs: `FuelMeasurementType="Mass" FuelMeasurementMassType="Pounds" ` +
				`FuelMeasurementVolumeType="USGallons"`,
			want: "lb",
		},
		{
			name:  "mass of no known unit",
			attrs: `FuelMeasurementType="Mass" FuelMeasurementMassType="Stones"`,
			want:  "kg",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			aircraft := ""
			if tc.attrs != "" {
				aircraft = `<Aircraft Name="X" ` + tc.attrs + `><LoadingPoints>` +
					`<FuelLoadingPoint Name="Fuel" /></LoadingPoints></Aircraft>`
			}

			r, err := parsePlan(strings.NewReader(`<DivelementsFlightPlanner>` + aircraft +
				`<PrimaryRoute Start="N450000.00 E0110000.00" StartType="Aerodrome">` +
				`<RhumbLineRoute To="N451000.00 E0110000.00" ToType="Aerodrome" />` +
				`<WeightBalance><LoadingPoint Name="Fuel" Weight="113.56" /></WeightBalance>` +
				`</PrimaryRoute></DivelementsFlightPlanner>`))
			if err != nil {
				t.Fatal(err)
			}

			if r.FuelShown != tc.want ||
				!slices.Equal(r.Loads, []route.Load{{Name: "Fuel", Fuel: true, Amount: 113.56}}) {
				t.Errorf("shown %q, want %q, loads %+v", r.FuelShown, tc.want, r.Loads)
			}
		})
	}
}

// SkyDemon tells what each point is, the avionics look for it by that.
func TestParseTypes(t *testing.T) {
	t.Parallel()

	r := parseFile(t, "Bonn-Hangelar round.flightplan")

	types := make([]string, 0, len(r.Points))
	for _, p := range r.Points {
		types = append(types, p.Type)
	}

	want := []string{
		"Aerodrome", "Aerodrome", "ReportingPoint", "ReportingPoint", "ReportingPoint",
		"Aerodrome", "RadioAid", "Aerodrome",
	}
	if !slices.Equal(types, want) || r.Points[6].Aerodrome || !r.Points[5].Aerodrome {
		t.Errorf("types %v, want %v", types, want)
	}

	// A point picked on a town is a Town, no aerodrome.
	r = parseFile(t, "Plauen - Zwickau.flightplan")

	types = types[:0]
	for _, p := range r.Points {
		types = append(types, p.Type)
	}

	want = []string{"Aerodrome", "Town", "ReportingPoint", "Town", "Aerodrome"}
	if !slices.Equal(types, want) || r.Points[1].Aerodrome || r.Points[3].Aerodrome {
		t.Errorf("types %v, want %v", types, want)
	}

	// One of the pilot's user waypoints is a UserWaypoint, no aerodrome,
	// also the start; one is about 25 m off a reporting point.
	r = parseFile(t, "Meerane - Altenburg.flightplan")

	types = types[:0]
	for _, p := range r.Points {
		types = append(types, p.Type)
	}

	want = []string{
		"UserWaypoint", "UserWaypoint", "ReportingPoint", "UserWaypoint", "Town", "Aerodrome",
	}
	if !slices.Equal(types, want) || r.Points[0].Aerodrome || r.Points[3].Aerodrome ||
		math.Abs(r.Points[3].Lat-r.Points[2].Lat) > 0.001 ||
		math.Abs(r.Points[3].Lon-r.Points[2].Lon) > 0.001 {
		t.Errorf("types %v, want %v: %+v", types, want, r.Points)
	}
}

func TestParseDirect(t *testing.T) {
	t.Parallel()

	b, err := os.ReadFile("testdata/Padova - TrevisoS.Angelo.flightplan")
	if err != nil {
		t.Fatal(err)
	}

	r, err := parsePlan(strings.NewReader(strings.ReplaceAll(string(b), "\n", "\r\n")))
	if err != nil {
		t.Fatal(err)
	}

	if len(r.Points) != 2 || !r.Points[0].Aerodrome || !r.Points[1].Aerodrome {
		t.Fatalf("got %+v", r)
	}

	if !near(r.Points[1].Lat, 45+39.0/60+3.0/3600) || !near(r.Points[1].Lon, 12+11.0/60+52.0/3600) {
		t.Errorf("LIPH at %+v", r.Points[1])
	}
}

func TestParseSouthWestAndLevels(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		level string
		want  int
	}{
		{"FL55", 5500},
		{"fl 75", 0},
		{"MSL", 0},
		{"", 0},
		{"-100", 0},
		{"3500", 3500},
		// Above FL999 is no level, nor does it overflow.
		{"FL999", 99900},
		{"FL1000", 0},
		{"FL99999999999999999", 0},
		{"99900", 99900},
		{"99901", 0},
		{"99999999999999999999", 0},
	} {
		in := `<DivelementsFlightPlanner><PrimaryRoute Start="S334649.50 W0701442.00" StartType="Aerodrome"` +
			` Level="` + tc.level + `" Rules="Ifr"><GreatCircleRoute To="S334600.00 W0701400.00" ToType="Waypoint" />` +
			`</PrimaryRoute></DivelementsFlightPlanner>`

		r, err := parsePlan(strings.NewReader(in))
		if err != nil {
			t.Fatal(err)
		}

		if r.LevelFt != tc.want || r.VFR {
			t.Errorf("level %q: %+v", tc.level, r)
		}

		p := r.Points[0]
		if !near(p.Lat, -(33+46.0/60+49.5/3600)) || !near(p.Lon, -(70+14.0/60+42.0/3600)) {
			t.Errorf("start %+v", p)
		}

		if r.Points[1].Aerodrome {
			t.Error("a waypoint as aerodrome")
		}
	}
}

// ReadPlanned reads a route's aircraft, referred to or held, and its
// PrimaryRoute's cruise profile, of the second route's none; none
// without either. A file that isn't a route is an error.
func TestReadPlanned(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		want flightplan.Planned
	}{
		{"Bonn-Hangelar round.flightplan", flightplan.Planned{
			Name: "Diamond DA40D", Registration: "D-EXXX", CruiseProfile: "55 %",
		}},
		{"Kamenz - Rothenburg.flightplan", flightplan.Planned{
			Name: "Diamond DA40D", Registration: "D-EXXX", CruiseProfile: "55 %",
		}},
		{"Test Airfield - Test Field.flightplan", flightplan.Planned{
			Name: "Test Single", Registration: "D-EZZZ", CruiseProfile: "Cruise",
		}},
	} {
		f, err := os.Open("testdata/" + tc.name)
		if err != nil {
			t.Fatal(err)
		}

		got, err := flightplan.ReadPlanned(f)
		_ = f.Close()

		if err != nil || got != tc.want {
			t.Errorf("%s: %+v, %v", tc.name, got, err)
		}
	}

	got, err := flightplan.ReadPlanned(strings.NewReader(`<DivelementsFlightPlanner>` +
		`<PrimaryRoute Start="N510000.00 E0140000.00" /><Route CruiseProfile="75 %" />` +
		`</DivelementsFlightPlanner>`))
	if err != nil || got != (flightplan.Planned{}) {
		t.Errorf("none: %+v, %v", got, err)
	}

	// The one selected, behind another.
	got, err = flightplan.ReadPlanned(strings.NewReader(`<DivelementsFlightPlanner>` +
		`<Route CruiseProfile="55 %"><RhumbLineRoute /></Route>` +
		`<PrimaryRoute CruiseProfile="75 %" /></DivelementsFlightPlanner>`))
	if err != nil || got.CruiseProfile != "75 %" {
		t.Errorf("behind another: %+v, %v", got, err)
	}

	// Saved in Windows-1252 without saying so.
	got, err = flightplan.ReadPlanned(strings.NewReader("<DivelementsFlightPlanner>" +
		"<AircraftReference Name=\"M\xfcller\" Registration=\"D-EXXX\" />" +
		"<PrimaryRoute CruiseProfile=\"75 %\" /></DivelementsFlightPlanner>"))
	if err != nil || got.Name != "Müller" || got.CruiseProfile != "75 %" {
		t.Errorf("Windows-1252: %+v, %v", got, err)
	}

	// As ParseRoutes reads them: saved as UTF-16 in Notepad, and with
	// UTF-8's byte order mark, which wins over what is declared.
	plan := `<?xml version="1.0" encoding="windows-1252"?><DivelementsFlightPlanner>` +
		`<AircraftReference Name="Müller" Registration="D-EXXX" />` +
		`<PrimaryRoute CruiseProfile="75 %" /></DivelementsFlightPlanner>`

	units := utf16.Encode([]rune(strings.Replace(plan, "windows-1252", "utf-16", 1)))
	utf16LE := []byte{0xFF, 0xFE}

	for _, u := range units {
		utf16LE = binary.LittleEndian.AppendUint16(utf16LE, u)
	}

	for name, doc := range map[string][]byte{
		"UTF-16":    utf16LE,
		"UTF-8 BOM": append([]byte("\xEF\xBB\xBF"), plan...),
	} {
		got, err = flightplan.ReadPlanned(bytes.NewReader(doc))
		if err != nil || got.Name != "Müller" || got.CruiseProfile != "75 %" {
			t.Errorf("%s: %+v, %v", name, got, err)
		}
	}

	for _, doc := range []string{
		"{}", "<DivelementsFlightPlanner/>",
		// The PrimaryRoute beyond what is read.
		"<DivelementsFlightPlanner><Aircraft>" + strings.Repeat(" ", 64<<10) +
			"</Aircraft><PrimaryRoute /></DivelementsFlightPlanner>",
	} {
		_, err := flightplan.ReadPlanned(strings.NewReader(doc))
		if err == nil {
			t.Errorf("%.40s: read", doc)
		}
	}
}

// errNotRead is a read beyond the largest route.
var errNotRead = errors.New("not read")

func TestParseErrors(t *testing.T) {
	t.Parallel()

	// More than any route, not read to its end.
	huge := io.MultiReader(strings.NewReader("<DivelementsFlightPlanner>"+
		strings.Repeat(" ", flightplan.MaxFile)), iotest.ErrReader(errNotRead))

	_, err := parsePlan(huge)
	if !errors.Is(err, fileio.ErrTooBig) {
		t.Errorf("too large: %v", err)
	}

	plan := func(start, to string) string {
		return `<DivelementsFlightPlanner><PrimaryRoute Start="` + start + `" StartType="Aerodrome">` +
			`<RhumbLineRoute To="` + to + `" ToType="Aerodrome" /></PrimaryRoute></DivelementsFlightPlanner>`
	}

	good := "N512526.35 E0121411.00"

	for name, doc := range map[string]string{
		"not XML":         "{}",
		"no route":        "<DivelementsFlightPlanner/>",
		"one point":       `<DivelementsFlightPlanner><PrimaryRoute Start="` + good + `"/></DivelementsFlightPlanner>`,
		"no start":        plan("", good),
		"bad hemisphere":  plan("X512526.35 E0121411.00", good),
		"lat as lon":      plan("E512526.35 N0121411.00", good),
		"minutes over 59": plan(good, "N516026.35 E0121411.00"),
		"seconds 60":      plan(good, "N512560.00 E0121411.00"),
		"over the pole":   plan(good, "N910000.00 E0121411.00"),
		"lon over 180":    plan(good, "N512526.35 E1810000.00"),
		"too short":       plan(good, "N5125 E01214"),
		"one part":        plan(good, "N512526.35"),
		"NaN seconds":     plan(good, "N5125NaN E0121411.00"),
		"signed degrees":  plan(good, "N-10000.00 E0121411.00"),
		"signed minutes":  plan(good, "N51+526.35 E0121411.00"),
		"signed seconds":  plan(good, "N5125+6.35 E0121411.00"),
		"exponent":        plan(good, "N51251e1 E0121411.00"),
		"two dots":        plan(good, "N512526.3.5 E0121411.00"),
		"short seconds":   plan(good, "N5125.55 E0121411.00"),
	} {
		_, err := parsePlan(strings.NewReader(doc))
		if err == nil {
			t.Errorf("%s: parsed", name)
		}
	}

	// The bad point is numbered as a point of the route: the element
	// without a To before it is no point.
	doc := `<DivelementsFlightPlanner><PrimaryRoute Start="` + good + `"><WeightBalance/>` +
		`<RhumbLineRoute To="X1" /></PrimaryRoute></DivelementsFlightPlanner>`

	_, err = parsePlan(strings.NewReader(doc))
	if err == nil || !strings.HasPrefix(err.Error(), "point 1:") {
		t.Errorf("error %v", err)
	}
}

// checkFuel checks a's capacities, fuel and weights against want's.
func checkFuel(t *testing.T, a, want *flightplan.Aircraft) {
	t.Helper()

	if !slices.Equal(a.Capacities, want.Capacities) || a.FuelMass != want.FuelMass ||
		a.FuelKgPerL != want.FuelKgPerL || a.FuelShown != want.FuelShown ||
		a.FuelUnitKnown != want.FuelUnitKnown || a.Flown.TaxiFuel != want.Flown.TaxiFuel ||
		a.MaxKg != want.MaxKg || a.EmptyKg != want.EmptyKg ||
		a.FuelUnusable != want.FuelUnusable || a.Reserves != want.Reserves {
		t.Errorf(
			"fuel: %+v, %v, %v, %q, %v, %v, %v, %v, %v, %+v",
			a.Capacities,
			a.FuelMass,
			a.FuelKgPerL,
			a.FuelShown,
			a.FuelUnitKnown,
			a.Flown.TaxiFuel,
			a.MaxKg,
			a.EmptyKg,
			a.FuelUnusable,
			a.Reserves,
		)
	}
}

// plainAircraft are the aircraft of all, without their cruise profiles.
func plainAircraft(all []flightplan.Aircraft) []route.Aircraft {
	out := make([]route.Aircraft, 0, len(all))
	for i := range all {
		out = append(out, all[i].Aircraft)
	}

	return out
}

// The reserves are SkyDemon's, each none where it isn't there or is no real
// value.
func TestAircraftReserves(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		attrs string
		want  flightplan.Reserves
	}{
		{"", flightplan.Reserves{}},
		{
			`LandingFuel="4.5" FuelContingency="0.075" HoldingMinutes="45" FinalReserveMinutes="30"`,
			flightplan.Reserves{
				Landing: 4.5, Contingency: 0.075, HoldingMinutes: 45, FinalMinutes: 30,
			},
		},
		{
			`LandingFuel="-4" FuelContingency="NaN" HoldingMinutes="" FinalReserveMinutes="1e9"`,
			flightplan.Reserves{},
		},
		{`FuelContingency="10"`, flightplan.Reserves{Contingency: 10}},
		{`FuelContingency="10.5"`, flightplan.Reserves{}},
	} {
		got, err := flightplan.ParseAircraft(strings.NewReader("<Aircraft " + tc.attrs + "/>"))
		if err != nil || got.Reserves != tc.want {
			t.Errorf("%s: %+v, %v", tc.attrs, got.Reserves, err)
		}
	}
}

// The best glide is SkyDemon's, 0 for what nobody filled in.
func TestAircraftGlide(t *testing.T) {
	t.Parallel()

	for attrs, want := range map[string][2]float64{
		"": {0, 0},
		`GlideAirspeed="73.00" GlideRatio="8.80"`: {73, 8.8},
		`GlideAirspeed="-1" GlideRatio="NaN"`:     {0, 0},
	} {
		got, err := flightplan.ParseAircraft(strings.NewReader("<Aircraft " + attrs + "/>"))
		if err != nil || [2]float64{got.GlideKIAS, got.GlideRatio} != want {
			t.Errorf("%s: %v kt, %v, %v", attrs, got.GlideKIAS, got.GlideRatio, err)
		}
	}
}

// What an hour costs is 0 for what is none, and with its fuel unless SkyDemon
// says that it isn't. A fuel is known by any of SkyDemon's names for it.
func TestAircraftCost(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		attrs   string
		cost    float64
		without bool
		fuel    flightplan.FuelKind
	}{
		{"", 0, false, ""},
		{`HourlyCost="180.5" HourlyCostIncludesFuel="True" FuelType="JetA"`, 180.5, false, "jet"},
		{`HourlyCost="150" HourlyCostIncludesFuel="False" FuelType="AvGas100LL"`, 150, true, "avgas"},
		{`HourlyCost="0" HourlyCostIncludesFuel="false" FuelType="MoDiesel"`, 0, true, "diesel"},
		{`HourlyCost="-180" HourlyCostIncludesFuel="?" FuelType="Mogas"`, 0, false, "mogas"},
		{`HourlyCost="1e9" FuelType="None"`, 0, false, ""},
		{`HourlyCost="180 EUR"`, 0, false, ""},
	} {
		got, err := flightplan.ParseAircraft(strings.NewReader("<Aircraft " + tc.attrs + "/>"))
		if err != nil || got.HourlyCost != tc.cost || got.CostWithoutFuel != tc.without ||
			got.Fuel != tc.fuel {
			t.Errorf("%s: %v, %t, %q, %v", tc.attrs, got.HourlyCost, got.CostWithoutFuel, got.Fuel,
				err)
		}
	}
}

// The datum may be anywhere, so an arm may be below 0. An envelope of which
// one corner can't be read has no limits, as those of the others are other
// ones.
func TestAircraftArms(t *testing.T) {
	t.Parallel()

	const (
		points = `<LoadingPoints><LoadingPoint Name="Pilot" LeverArm="-120.5" />` +
			`<LoadingPoint Name="Rear" LeverArm="far" /><FuelLoadingPoint Name="Tank" ` +
			`LeverArm="-2e9" /><LoadingPoint Name="Baggage" LeverArm="800" /></LoadingPoints>`
		first, second = "-50.5,600,", "120,1150"
	)

	const byArm, attr = flightplan.LimitsByArm, ` EnvelopeType="datumDistance "`

	for _, tc := range []struct {
		typ, envelope string
		limits        []flightplan.Limit
		limitsType    string
	}{
		{
			attr, first + second,
			[]flightplan.Limit{{ArmMM: -50.5, Kg: 600}, {ArmMM: 120, Kg: 1150}},
			byArm,
		},
		{attr, first + "far," + second, nil, byArm},
		{attr, first + "far,700," + second, nil, byArm},
		{attr, first + "100,-5," + second, nil, byArm},
		{attr, first + "NaN,700," + second, nil, byArm},
		{attr, " ", nil, ""},
		{` EnvelopeType="Moment"`, first + second, nil, "Moment"},
		{` EnvelopeType="Moment"`, "", nil, ""},
		{"", first + second, nil, "unknown"},
	} {
		text := `<Aircraft Name="Test" EmptyArmLon="-12.5"` + tc.typ + ` Envelope="` + tc.envelope +
			`">` + points + `</Aircraft>`

		a, err := flightplan.ParseAircraft(strings.NewReader(text))
		if err != nil {
			t.Fatal(err)
		}

		if !slices.Equal(a.ArmsMM, []float64{-120.5, 0, 0, 800}) || a.EmptyArmMM != -12.5 ||
			!slices.Equal(a.Limits, tc.limits) || a.LimitsType != tc.limitsType {
			t.Errorf("%s: arms %v, empty %v, limits %v of %q", tc.envelope, a.ArmsMM, a.EmptyArmMM,
				a.Limits, a.LimitsType)
		}
	}
}

// Any arm across the aircraft is told, whatever it is of, and that it isn't
// an aeroplane, whose arms may just not be filled in.
func TestAircraftLateral(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		attrs, point string
		want         bool
	}{
		{"", "", false},
		{`EmptyArmLat="0.00" MinimumArmLat="0.00" MaximumArmLat="0"`, `LeverArmLat="0.00"`, false},
		{`EmptyArmLat="far"`, `LeverArmLat="NaN"`, false},
		{`EmptyArmLat="-1.5"`, "", true},
		{`MinimumArmLat="-80"`, "", true},
		{`MaximumArmLat="80"`, "", true},
		{"", `LeverArmLat="250.00"`, true},
		{`AirframeType="aeroplane "`, "", false},
		{`AirframeType=" "`, "", false},
		{`AirframeType="Helicopter" EmptyArmLat="0.00"`, `LeverArmLat="0.00"`, true},
	} {
		a, err := flightplan.ParseAircraft(strings.NewReader(`<Aircraft ` + tc.attrs +
			`><LoadingPoints><LoadingPoint ` + tc.point + ` /></LoadingPoints></Aircraft>`))
		if err != nil {
			t.Fatal(err)
		}

		if a.Lateral != tc.want {
			t.Errorf("%s, %s: %t", tc.attrs, tc.point, a.Lateral)
		}
	}
}

// An .aircraft file gives the whole aircraft: also the arms and limits of its
// weight and balance, its climb and descent and its equipment. What isn't
// one is told as that, by the file in a folder.
func TestAircraftInFull(t *testing.T) {
	t.Parallel()

	b, err := os.ReadFile("testdata/Diamond DA40D (D-EXXX).aircraft")
	if err != nil {
		t.Fatal(err)
	}

	a, err := flightplan.ParseAircraft(bytes.NewReader(b))
	if err != nil {
		t.Fatal(err)
	}

	if !slices.Equal(a.ArmsMM, []float64{2630, 2300, 2300, 3250, 3250, 3650, 2630}) ||
		a.EmptyArmMM != 2443.1 || a.Lateral {
		t.Errorf("arms: %v, empty %v, across %t", a.ArmsMM, a.EmptyArmMM, a.Lateral)
	}

	if !slices.Equal(a.Limits, []flightplan.Limit{
		{ArmMM: 2400, Kg: 780},
		{ArmMM: 2400, Kg: 980},
		{ArmMM: 2460, Kg: 1150},
		{ArmMM: 2550, Kg: 1150},
		{ArmMM: 2550, Kg: 780},
	}) || a.LimitsType != flightplan.LimitsByArm {
		t.Errorf("limits: %v of %q", a.Limits, a.LimitsType)
	}

	if f := a.Flown; f.ClimbFpm != 560 || f.ClimbFpmCeiling != 109 || f.DescentFpm != 700 ||
		f.CeilingFt != 16400 || f.Entries != nil {
		t.Errorf("flown: %+v", f)
	}

	if a.Equipment.COMNAV != "DGLOVY" || a.Equipment.Surveillance != "S" {
		t.Errorf("equipment: %+v", a.Equipment)
	}

	for text, want := range map[string]string{
		`<DivelementsFlightPlanner />`: "no Aircraft, but DivelementsFlightPlanner",
		`<Aircraft`:                    "aircraft: XML syntax error on line 1: unexpected EOF",
	} {
		_, err = flightplan.ParseAircraft(strings.NewReader(text))
		if err == nil || err.Error() != want {
			t.Errorf("%s: %v, want %s", text, err, want)
		}
	}

	_, err = flightplan.AircraftIn(fstest.MapFS{"a.aircraft": {Data: []byte("<Aircraft")}})
	if err == nil || err.Error() !=
		"read aircraft a.aircraft: XML syntax error on line 1: unexpected EOF" {
		t.Errorf("in a folder: %v", err)
	}
}

// The aircraft of SkyDemon's folder are listed by their files, other
// files left out, with the files that couldn't be read, each with its
// cruise profiles in its order, by level, and its loading points' defaults
// in their order, none below 0.
func TestAircraftIn(t *testing.T) {
	t.Parallel()

	all, err := flightplan.AircraftIn(os.DirFS("testdata"))
	if err != nil || !slices.Equal(plainAircraft(all), []route.Aircraft{
		{Name: "Diamond DA40D", Registration: "D-EXXX", Type: "DA40"},
	}) {
		t.Fatalf("testdata: %+v, %v", all, err)
	}

	if c := all[0].Cruise; len(c) != 3 || c[0].Name != "55 %" || c[2].Name != "75 %" ||
		!c[1].TrueAirspeed || len(c[1].Entries) != 17 ||
		c[1].Entries[0] != (route.CruiseEntry{LevelFt: 1000, Kt: 111, Burn: 16.7}) {
		t.Errorf("cruise: %+v", c)
	}

	if d := all[0].Defaults; !slices.Equal(d, []route.Load{
		{Name: "Main Fuel Tank", Fuel: true, Amount: 74},
		{Name: "Pilot", Amount: 80},
		{Name: "Front Passenger"},
		{Name: "Row 1 Left"},
		{Name: "Row 1 Right"},
		{Name: "Baggage", Amount: 5},
		{Name: "Auxiliary Fuel Tank", Fuel: true, Amount: 74},
	}) {
		t.Errorf("defaults: %+v", d)
	}

	// The tanks' capacities, in litres, the diesel's density, the unit
	// SkyDemon shows it in, the weights, the unusable and the taxi fuel, and
	// what it plans beside the trip.
	checkFuel(t, &all[0], &flightplan.Aircraft{
		Capacities: []float64{77, 0, 0, 0, 0, 0, 77}, FuelKgPerL: 0.84, FuelUnitKnown: true,
		FuelShown: flightplan.FuelShownUSGallons, MaxKg: 1150, EmptyKg: 824.6, FuelUnusable: 6,
		Flown:    route.Performance{TaxiFuel: 8},
		Reserves: flightplan.Reserves{Landing: 5, Contingency: 0.05, HoldingMinutes: 45},
	})

	all, err = flightplan.AircraftIn(fstest.MapFS{
		"m.aircraft": {Data: []byte(`<Aircraft Name="M" Registration="D-EMMM" ` +
			`FuelMeasurementType="Mass" FuelType="JetA"><LoadingPoints>` +
			`<FuelLoadingPoint Name="T" Capacity="100" Unusable="200" />` +
			`<Other Name="X" /><LoadingPoint Name="P" DefaultValue="-1" Capacity="40" />` +
			`</LoadingPoints><CruiseProfiles>` +
			`<CruiseProfile Name="Fast" AirspeedType="Indicated" Airspeed="150" FuelBurn="90" />` +
			`<CruiseProfile Name="Slow" AirspeedType="True" Airspeed="100">` +
			`<Entry Level="6000" Airspeed="110" /><Entry Level="2000" Airspeed="100" />` +
			`</CruiseProfile></CruiseProfiles></Aircraft>`)},
	})
	if err != nil || len(all) != 1 {
		t.Fatalf("by mass: %+v, %v", all, err)
	}

	// Indicated, of one airspeed, at 0 ft; the entries by level.
	if c := all[0].Cruise; len(c) != 2 || c[0].TrueAirspeed || !slices.Equal(c[0].Entries,
		[]route.CruiseEntry{{LevelFt: 0, Kt: 150, Burn: 90}}) || !c[1].TrueAirspeed ||
		!slices.Equal(c[1].Entries, []route.CruiseEntry{
			{LevelFt: 2000, Kt: 100}, {LevelFt: 6000, Kt: 110},
		}) {
		t.Errorf("cruise: %+v", c)
	}

	if d := all[0].Defaults; !slices.Equal(d, []route.Load{
		{Name: "T", Fuel: true}, {Name: "P"},
	}) {
		t.Errorf("defaults: %+v", d)
	}

	// Unusable fuel no more than the tank holds.
	checkFuel(t, &all[0], &flightplan.Aircraft{
		Capacities: []float64{100, 40}, FuelMass: true, FuelKgPerL: 0.8, FuelUnitKnown: true,
		FuelShown: flightplan.FuelShownKg, FuelUnusable: 100,
	})

	got, err := flightplan.AircraftIn(fstest.MapFS{
		"b.AIRCRAFT":   {Data: []byte(`<Aircraft Name="B" Registration="D-EBBB" />`)},
		"a.aircraft":   {Data: []byte(`<Aircraft Name="A" Registration="D-EAAA" />`)},
		"c.aircraft":   {Data: []byte(`<Aircraft`)},
		"d.aircraft/x": {Data: []byte(`<Aircraft Name="D" />`)},
		"e.flightplan": {Data: []byte(`<Aircraft Name="E" />`)},
	})
	if err == nil || !slices.Equal(plainAircraft(got), []route.Aircraft{
		{
			Name:         "A",
			Registration: "D-EAAA",
			Type:         "",
		},
		{Name: "B", Registration: "D-EBBB", Type: ""},
	}) {
		t.Errorf("folder: %+v, %v", got, err)
	}

	_, err = flightplan.AircraftIn(os.DirFS("testdata/none"))
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("no folder: %v", err)
	}
}

// parseRoutesFile parses every route of the file name of the testdata,
// with the aircraft of the testdata.
func parseRoutesFile(t *testing.T, name string) []flightplan.Route {
	t.Helper()

	f, err := os.Open("testdata/" + name)
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = f.Close() }()

	routes, skipped, err := flightplan.ParseRoutes(f, os.DirFS("testdata"))
	if err != nil || skipped != nil {
		t.Fatal(err, skipped)
	}

	return routes
}

// A plan with several landings is a route for each flight, in the file's
// order, each with its own points, level, rules, cruise profile and loads,
// all with the one aircraft.
func TestParseRoutes(t *testing.T) {
	t.Parallel()

	routes := parseRoutesFile(t, "Kamenz - Rothenburg.flightplan")
	if len(routes) != 3 {
		t.Fatalf("%d routes", len(routes))
	}

	for i, w := range []struct {
		points      int
		levelFt     int
		flightLevel bool
		vfr         bool
		cruise      string
		used        string
		fuel        float64
		loads       int
	}{
		{3, 2500, false, true, "55 %", "55 %", 120, 4},
		{3, 5500, true, false, "65 %", "65 %", 100, 4},
		// A profile the aircraft hasn't: its first.
		{2, 3000, false, true, "99 %", "55 %", 80, 2},
	} {
		r := routes[i]

		if len(r.Points) != w.points || r.LevelFt != w.levelFt || r.FlightLevel != w.flightLevel ||
			r.VFR != w.vfr || r.CruiseProfile != w.cruise {
			t.Errorf("route %d: %+v", i+1, r)
		}

		if r.Performance == nil || r.Performance.Cruise != w.used ||
			r.Performance.CruiseMissing != (w.cruise != w.used) {
			t.Errorf("route %d: performance %+v", i+1, r.Performance)
		}

		if len(r.Loads) != w.loads || !r.Loads[0].Fuel || r.Loads[0].Amount != w.fuel ||
			r.Fuel() != w.fuel {
			t.Errorf("route %d: loads %+v, fuel %v", i+1, r.Loads, r.Fuel())
		}

		if r.Aircraft.Registration != "D-EXXX" || !r.AircraftReferred ||
			r.AircraftFile != "Diamond DA40D (D-EXXX).aircraft" || r.Profile == nil {
			t.Errorf("route %d: aircraft %+v from %q", i+1, r.Aircraft, r.AircraftFile)
		}
	}

	// Each starts where the one before landed.
	for i := 1; i < len(routes); i++ {
		end, start := routes[i-1].Points[len(routes[i-1].Points)-1], routes[i].Points[0]
		if !near(end.Lat, start.Lat) || !near(end.Lon, start.Lon) || !start.Aerodrome {
			t.Errorf("route %d starts at %+v, not at %+v", i+1, start, end)
		}
	}

	// The route's level for a leg without its own, the leg's else.
	if p := routes[1].Points; p[1].LevelFt != 4000 || p[1].FlightLevel || !p[1].LevelAtEnd ||
		p[2].LevelFt != 5500 || !p[2].FlightLevel {
		t.Errorf("route 2's points %+v", p)
	}
}

// The routes of a file share their aircraft, whole.
func TestParseRoutesPlane(t *testing.T) {
	t.Parallel()

	routes := parseRoutesFile(t, "Kamenz - Rothenburg.flightplan")
	for i, r := range routes {
		if r.Plane == nil || r.Plane.Registration != "D-EXXX" || r.Plane != routes[0].Plane {
			t.Errorf("route %d: aircraft %+v", i+1, r.Plane)
		}
	}
}

// A file of one route is one route, of one.
func TestParseRoutesOne(t *testing.T) {
	t.Parallel()

	routes := parseRoutesFile(t, "Bonn-Hangelar round.flightplan")
	if len(routes) != 1 || routes[0].FileRoutes != 1 {
		t.Errorf("routes %+v", routes)
	}
}

// The aerodromes of legXML's routes, north of each other.
const (
	southXML = "N510000.00 E0120000.00"
	midXML   = "N511000.00 E0120000.00"
	northXML = "N512000.00 E0120000.00"
)

// legXML is a route of one leg, the element, from start to to.
func legXML(element, start, to string) string {
	return `<` + element + ` Start="` + start + `" StartType="Aerodrome" Level="2000">` +
		`<RhumbLineRoute To="` + to + `" ToType="Aerodrome" /></` + element + `>`
}

// planXML is a file of routes, of an aircraft it refers to.
func planXML(routes ...string) string {
	return `<DivelementsFlightPlanner><AircraftReference Name="X" Registration="D-EXYZ" />` +
		strings.Join(routes, "") + `</DivelementsFlightPlanner>`
}

// The routes are in the file's order, whatever comes between and whichever
// is the PrimaryRoute, the one selected in SkyDemon: without one, or
// where none can be read, there are none.
func TestParseRoutesOrderAndErrors(t *testing.T) {
	t.Parallel()

	for selected := range 3 {
		elements := []string{"Route", "Route", "Route"}
		elements[selected] = "PrimaryRoute"

		plan := planXML(legXML(elements[0], southXML, midXML), "<Other/>",
			legXML(elements[1], midXML, northXML), legXML(elements[2], northXML, southXML))

		routes, skipped, err := flightplan.ParseRoutes(strings.NewReader(plan), nil)
		if err != nil || skipped != nil || len(routes) != 3 {
			t.Fatalf("%d routes, %v, %v", len(routes), skipped, err)
		}

		for i, lat := range []float64{51, 51 + 10.0/60, 51 + 20.0/60} {
			r := routes[i]
			if !near(r.Points[0].Lat, lat) || r.Number != i+1 || r.FileRoutes != 3 ||
				r.Selected != (i == selected) ||
				r.Aircraft.Registration != "D-EXYZ" {
				t.Errorf("route %d selected, route %d: %+v", selected+1, i+1, r)
			}
		}
	}

	for name, w := range map[string]struct {
		doc, err string
	}{
		"routes without a primary one": {
			planXML(legXML("Route", southXML, midXML)),
			"no PrimaryRoute",
		},
		"none that can be read": {
			planXML(legXML("Route", southXML, "X1"), legXML("PrimaryRoute", "X2", midXML)),
			"point 1: ",
		},
	} {
		_, _, err := flightplan.ParseRoutes(strings.NewReader(w.doc), nil)
		if err == nil || !strings.HasPrefix(err.Error(), w.err) {
			t.Errorf("%s: %v, want %q…", name, err, w.err)
		}
	}
}

// A route that can't be read, e.g. one SkyDemon saved without points yet,
// is left out, also the one selected; the others are read, numbered in the
// file.
func TestParseRoutesLeftOut(t *testing.T) {
	t.Parallel()

	partly := planXML(legXML("PrimaryRoute", southXML, midXML), legXML("Route", "X1", northXML),
		`<Route Start="`+northXML+`" />`, legXML("Route", northXML, southXML))

	routes, skipped, err := flightplan.ParseRoutes(strings.NewReader(partly), nil)
	if err != nil || len(routes) != 2 || len(skipped) != 2 ||
		!strings.HasPrefix(skipped[0].Error(), "route 2: start: ") ||
		skipped[1].Error() != "route 3: a route needs at least two points" {
		t.Fatalf("%d routes, %v, %v", len(routes), skipped, err)
	}

	if routes[0].Number != 1 || routes[1].Number != 4 || routes[1].FileRoutes != 4 ||
		!near(routes[1].Points[0].Lat, 51+20.0/60) {
		t.Errorf("routes %+v", routes)
	}

	// So is the one selected.
	unread := planXML(legXML("Route", southXML, midXML), `<PrimaryRoute Start="`+midXML+`" />`)

	routes, skipped, err = flightplan.ParseRoutes(strings.NewReader(unread), nil)
	if err != nil || len(routes) != 1 || routes[0].Selected || routes[0].FileRoutes != 2 ||
		len(skipped) != 1 {
		t.Errorf("the one selected unread: %+v, %v, %v", routes, skipped, err)
	}
}

// A route's alternates are no points of it, wherever they are: with
// SkyDemon's ToType or without, as in a file published. One without a
// valid position is left out and counted, but for one to nowhere, and a route
// of one alone is none.
func TestParseAlternates(t *testing.T) {
	t.Parallel()

	const (
		start = `<PrimaryRoute Start="N510000.00 E0120000.00" Level="2500">`
		leg   = `<RhumbLineRoute To="N511000.00 E0120000.00" ToType="Aerodrome" Level="MSL" ` +
			`LevelChange="B" />`
		skyDemon = `<Alternate To="N512000.00 E0120000.00" ToType="Aerodrome" Level="2500" ` +
			`LevelChange="B" />`
		bare = `<Alternate To="N513000.00 E0120000.00" Level="2500" LevelChange="B" />`
	)

	for _, tc := range []struct {
		name, legs string
		want       []float64
		lost       int
	}{
		{"none", leg, nil, 0},
		{"SkyDemon's", leg + skyDemon, []float64{51 + 20.0/60}, 0},
		{"without its type", leg + bare, []float64{51.5}, 0},
		{"several", leg + bare + skyDemon, []float64{51.5, 51 + 20.0/60}, 0},
		{"before a leg", bare + leg, []float64{51.5}, 0},
		{"broken", leg + `<Alternate /><Alternate To="x" />` + bare, []float64{51.5}, 1},
		{"to nowhere", leg + `<Alternate /><Alternate To="" />`, nil, 0},
	} {
		routes, skipped, err := flightplan.ParseRoutes(strings.NewReader(
			`<DivelementsFlightPlanner>`+start+tc.legs+`</PrimaryRoute>`+
				`</DivelementsFlightPlanner>`), nil)
		if err != nil || len(skipped) != 0 || len(routes) != 1 {
			t.Fatalf("%s: %+v, %v, %v", tc.name, routes, skipped, err)
		}

		r := routes[0]
		if len(r.Points) != 2 || len(r.Alternates) != len(tc.want) || r.AlternatesLost != tc.lost {
			t.Errorf("%s: %+v", tc.name, r)

			continue
		}

		for i, a := range r.Alternates {
			if !near(a.Lat, tc.want[i]) || !a.Aerodrome || a.Type != route.TypeAerodrome {
				t.Errorf("%s: alternate %+v, want %v", tc.name, a, tc.want[i])
			}
		}
	}

	_, _, err := flightplan.ParseRoutes(strings.NewReader(
		`<DivelementsFlightPlanner>`+start+skyDemon+`</PrimaryRoute></DivelementsFlightPlanner>`),
		nil)
	if err == nil {
		t.Error("a route of an alternate alone")
	}
}

// A level is read as it is written, and one that isn't SkyDemon's isn't
// given.
func TestParseLevel(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		ft          int
		flightLevel bool
		want        string
	}{{2300, false, "2300"}, {5500, true, "FL55"}, {33000, true, "FL330"}, {400, true, "FL4"}} {
		text := flightplan.LevelAttr(tc.ft, tc.flightLevel)

		ft, isFL := flightplan.ParseLevel(text)
		if text != tc.want || ft != tc.ft || isFL != tc.flightLevel {
			t.Errorf("%d, %v: %s, read as %d, %v", tc.ft, tc.flightLevel, text, ft, isFL)
		}
	}

	// One between two flight levels stays in feet.
	if text := flightplan.LevelAttr(5550, true); text != "5550" {
		t.Errorf("5,550 ft are %s", text)
	}

	for _, text := range []string{"", "MSL", "FL", "-100", "0", "FL1000", "5500 ft"} {
		if ft, isFL := flightplan.ParseLevel(text); ft != 0 || isFL {
			t.Errorf("%q is %d, %v", text, ft, isFL)
		}
	}
}
