package simbrief

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// testPlan is the synthetic OFP's plan.
func testPlan(t *testing.T) *Plan {
	t.Helper()

	p, err := decodeOFP(readFixture(t, "ofp.json"))
	if err != nil {
		t.Fatal(err)
	}

	return p
}

// testAircraft is SkyDemon's folder of aircraft, with D-EXXX in a file
// named otherwise than SkyDemon names it.
func testAircraft() fstest.MapFS {
	return fstest.MapFS{
		"Other (D-EYYY).aircraft": {
			Data: []byte(`<Aircraft Name="Other" Registration="D-EYYY" />`),
		},
		"renamed.aircraft": {
			Data: []byte(`<Aircraft Name="Diamond DA40D" Registration="D-EXXX" Type="DA40" />`),
		},
		"broken.aircraft": {Data: []byte(`<Aircraft`)},
		"notes.txt":       {Data: []byte(`D-EXXX`)},
	}
}

// The synthetic OFP's file, in full, in the shape SkyDemon writes, with
// nothing of SkyDemonConnect's own.
func TestFlightPlanText(t *testing.T) {
	t.Parallel()

	got := string(FlightPlan(testPlan(t), nil))
	want := `<?xml version="1.0" encoding="utf-8"?>
<DivelementsFlightPlanner>
  <PrimaryRoute CourseType="GreatCircle" Start="N505157.30 E0070833.88" StartType="Aerodrome" Level="3500" Rules="Vfr">
    <RhumbLineRoute To="N503338.00 E0071029.00" ToType="Unknown" Level="MSL" LevelChange="B" />
    <RhumbLineRoute To="N504921.60 E0063811.50" ToType="RadioAid" Level="MSL" LevelChange="B" />
    <RhumbLineRoute To="N511349.30 E0063016.20" ToType="Aerodrome" Level="MSL" LevelChange="B" />
    <ReferencedAirfields />
  </PrimaryRoute>
</DivelementsFlightPlanner>
`

	if got != want {
		t.Errorf("file\n%s", got)
	}

	// The aircraft's reference comes first, as SkyDemon writes it.
	got = string(FlightPlan(testPlan(t), &flightplan.Aircraft{
		Name: "Diamond DA40D", Registration: "D-EXXX", Type: "DA40",
	}))
	want = strings.Replace(want, "<DivelementsFlightPlanner>\n", "<DivelementsFlightPlanner>\n"+
		`  <AircraftReference Name="Diamond DA40D" Registration="D-EXXX" />`+"\n", 1)

	if got != want {
		t.Errorf("with the aircraft\n%s", got)
	}

	// Above the transition altitude, a flight level.
	p := testPlan(t)
	p.LevelFt, p.FlightLevel = 7500, true
	got = string(FlightPlan(p, nil))
	want = strings.Replace(strings.Replace(want,
		`  <AircraftReference Name="Diamond DA40D" Registration="D-EXXX" />`+"\n", "", 1),
		`Level="3500"`, `Level="FL75"`, 1)

	if got != want {
		t.Errorf("at a flight level\n%s", got)
	}
}

// An alternate is the file's second route, after the plan's, from the
// destination at its own level, sharing the aircraft, without a time;
// the plan's stays the first, which the route server hands out at the
// departure, with SimBrief's off-block time as its time. Of an aircraft
// without loading points, neither has a weight and balance, see
// TestFlightPlanDefaults.
func TestFlightPlanAlternate(t *testing.T) {
	t.Parallel()

	p, err := decodeOFP(readFixture(t, "ofp-ifr.json"))
	if err != nil || p.Alternate == nil {
		t.Fatalf("%+v, %v", p, err)
	}

	b := FlightPlan(p, &flightplan.Aircraft{Name: "Bonanza", Registration: "N123AB"})

	text := string(b)
	if strings.Count(text, "<AircraftReference ") != 1 ||
		strings.Count(text, "<PrimaryRoute ") != 1 || strings.Count(text, "<Route ") != 1 ||
		strings.Count(text, " Time=") != 1 || strings.Contains(text, "WeightBalance") ||
		strings.Contains(text, "PlannedFuel") {
		t.Errorf("file\n%s", b)
	}

	routes, skipped, err := flightplan.ParseRoutes(bytes.NewReader(b), fstest.MapFS{})
	if err != nil || len(skipped) != 0 || len(routes) != 2 {
		t.Fatalf("%+v, %v, %v\n%s", routes, skipped, err, b)
	}

	main, alt := routes[0], routes[1]
	if len(main.Points) != len(p.Points) || main.LevelFt != 33000 || !main.FlightLevel ||
		main.VFR || len(main.Loads) != 0 || !main.Departure.Equal(p.Departure) ||
		p.Departure.IsZero() {
		t.Errorf("main %+v", main)
	}

	if len(alt.Points) != 3 || alt.LevelFt != 9000 || alt.FlightLevel || alt.VFR ||
		alt.Points[0].Lat != main.Points[len(main.Points)-1].Lat || len(alt.Loads) != 0 ||
		!alt.Departure.IsZero() ||
		alt.Points[1].LevelFt != 9000 || alt.Aircraft.Registration != "N123AB" {
		t.Errorf("alternate %+v", alt)
	}

	// Without an alternate, the plan's route alone, as FormatRoutes writes one.
	p.Alternate = nil
	if got := FlightPlan(p, nil); bytes.Contains(got, []byte("<Route ")) {
		t.Errorf("without\n%s", got)
	}
}

// The aircraft of the registration is found whatever its dashes and
// case, in any file; none without.
func TestMatch(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		registration string
		want         string
	}{
		{"D-EXXX", "Diamond DA40D"},
		{"DEXXX", "Diamond DA40D"},
		{"d-exxx", "Diamond DA40D"},
		// Of letters and digits only, see ident.PlainRegistration.
		{"D.EXXX", "Diamond DA40D"},
		{"D-EYYY", "Other"},
		{"N040SB", ""},
		{"", ""},
	} {
		a, found, err := Match(testAircraft(), tc.registration)
		if found != (tc.want != "") || a.Name != tc.want {
			t.Errorf("%q: %+v, %v", tc.registration, a, found)
		}

		// The broken file is told, but doesn't hide the others.
		if tc.registration != "" && err == nil {
			t.Errorf("%q: no error for the broken file", tc.registration)
		}
	}

	// Without SkyDemon's folder of aircraft, there is none, and no error.
	_, found, err := Match(os.DirFS(filepath.Join(t.TempDir(), "Aircraft")), "D-EXXX")
	if found || err != nil {
		t.Errorf("no folder: %v, %v", found, err)
	}
}

// Each import writes FileName, replacing it, also as the pilot saved it
// since: the record has it once, as written last, with its alternate. A
// file of the names earlier versions wrote, e.g. of the plan's airports,
// is left as it is. Nothing else is left in the folder.
func TestSave(t *testing.T) {
	t.Parallel()

	dir, recordPath := t.TempDir(), filepath.Join(t.TempDir(), "app", "simbrief-written.json")
	path := filepath.Join(dir, FileName)

	p, err := decodeOFP(readFixture(t, "ofp-ifr.json"))
	if err != nil || p.Alternate == nil {
		t.Fatalf("%+v, %v", p, err)
	}

	earlier := filepath.Join(dir, "SimBrief EDDK-EDLN.flightplan")

	err = os.WriteFile(earlier, []byte("an earlier version's"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	save := func(what string) {
		t.Helper()

		err := Save(dir, p, nil, recordPath, testutil.Log(t))
		if err != nil {
			t.Fatalf("%s: %v", what, err)
		}

		b, err := os.ReadFile(path)
		if err != nil || !bytes.Equal(b, FlightPlan(p, nil)) {
			t.Errorf("%s: file %q, %v", what, b, err)
		}

		var alternate []string
		if p.Alternate != nil {
			alternate = alternatePositions(p.Alternate)
		}

		r := readRecord(recordPath)
		if len(r.Files) != 1 || r.Files[0].Path != path || r.Files[0].SHA256 != sum(b) ||
			!slices.Equal(r.Files[0].Alternate, alternate) {
			t.Errorf("%s: record %+v", what, r)
		}
	}

	save("first")
	save("again")

	// Saved in SkyDemon since: replaced all the same.
	err = os.WriteFile(path, []byte("saved in SkyDemon"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	p.LevelFt = 4500
	p.Alternate = nil

	save("saved since")

	b, err := os.ReadFile(earlier)
	if err != nil || string(b) != "an earlier version's" {
		t.Errorf("the earlier version's file %q, %v", b, err)
	}

	if got := files(t, dir); !slices.Equal(got, []string{filepath.Base(earlier), FileName}) {
		t.Errorf("files %q", got)
	}
}

// files are the names of the files in dir, by name.
func files(t *testing.T, dir string) []string {
	t.Helper()

	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}

	out := make([]string, 0, len(entries))
	for _, e := range entries {
		out = append(out, e.Name())
	}

	return out
}

// The route of FileName is named after its plan's airports, as the files
// of earlier versions were, a code that is empty once cleaned ZZZZ, also
// once saved in SkyDemon since; another file, or one without a record,
// keeps its file's name.
func TestRouteName(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		origin, destination, want string
	}{
		{"EDDK", "EDLN", "SimBrief EDDK-EDLN"},
		{"eddk", "EDDK", "SimBrief EDDK-EDDK"},
		{`..\x/:*`, "", "SimBrief X-ZZZZ"},
		{"::", "EDDM", "SimBrief ZZZZ-EDDM"},
	} {
		got := routeName(&Plan{Origin: tc.origin, Destination: tc.destination})
		if got != tc.want {
			t.Errorf("%q %q: %q, want %q", tc.origin, tc.destination, got, tc.want)
		}
	}

	dir, recordPath := t.TempDir(), filepath.Join(t.TempDir(), "simbrief-written.json")
	path := filepath.Join(dir, FileName)

	err := Save(dir, testPlan(t), nil, recordPath, testutil.Log(t))
	if err == nil {
		err = os.WriteFile(path, []byte("saved in SkyDemon"), 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct{ record, path, want string }{
		{recordPath, path, "SimBrief EDDK-EDLN"},
		{recordPath, strings.ToUpper(path), "SimBrief EDDK-EDLN"},
		{recordPath, filepath.Join(dir, "Mine.flightplan"), ""},
		{filepath.Join(dir, "none.json"), path, ""},
		{"", path, ""},
	} {
		if got := RouteName(tc.record, tc.path); got != tc.want {
			t.Errorf("%s of %s: %q, want %q", tc.path, tc.record, got, tc.want)
		}
	}
}

// The record has the file before it is written, keeping the entry of the
// file there before, so that the route server, which may read the file
// at once, finds its alternate, and should the write fail, the one there
// is still the import's; once written, the record has the new file
// alone. A folder that isn't there is an error.
func TestSaveRecordedFirst(t *testing.T) {
	t.Parallel()

	dir, recordPath := t.TempDir(), filepath.Join(t.TempDir(), "simbrief-written.json")
	path := filepath.Join(dir, FileName)
	p := testPlan(t)

	err := Save(dir, p, nil, recordPath, testutil.Log(t))
	if err != nil {
		t.Fatal(err)
	}

	before := FlightPlan(p, nil)
	p.LevelFt = 4500
	data := FlightPlan(p, nil)

	var writes []record

	write := func(r record, recordAt string) error {
		b, err := os.ReadFile(path)
		if len(writes) == 0 && (err != nil || !bytes.Equal(b, before)) {
			t.Errorf("written before the record: %q, %v", b, err)
		}

		writes = append(writes, r)

		return r.write(recordAt)
	}

	err = save(dir, data, nil, "SimBrief EDDK-EDLN", "", recordPath, testutil.Log(t), write)
	if err != nil || len(writes) != 2 {
		t.Fatalf("%v, %d writes", err, len(writes))
	}

	if first := writes[0].Files; len(first) != 2 || first[0].SHA256 != sum(before) ||
		first[1].SHA256 != sum(data) {
		t.Errorf("first %+v", first)
	}

	if r := readRecord(recordPath); len(r.Files) != 1 || r.Files[0].SHA256 != sum(data) {
		t.Errorf("record %+v", r)
	}

	err = Save(filepath.Join(dir, "gone"), p, nil, "", testutil.Log(t))
	if err == nil {
		t.Error("no folder: no error")
	}
}

// Without a record, or with one that can't be read, the file is
// replaced all the same.
func TestSaveNoRecord(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, record string
		// data is the record's, nil for none.
		data []byte
	}{
		{"none", "", nil},
		{"missing", "simbrief-written.json", nil},
		{"corrupt", "simbrief-written.json", []byte(`{"files":[{"path":`)},
		{"not ours", "simbrief-written.json", []byte(`{"files":"x"}`)},
	} {
		dir, app := t.TempDir(), t.TempDir()
		p := testPlan(t)

		recordPath := ""
		if tc.record != "" {
			recordPath = filepath.Join(app, tc.record)
		}

		err := os.WriteFile(filepath.Join(dir, FileName), []byte("saved in SkyDemon"), 0o600)
		if err == nil && tc.data != nil {
			err = os.WriteFile(recordPath, tc.data, 0o600)
		}

		if err != nil {
			t.Fatal(err)
		}

		err = Save(dir, p, nil, recordPath, testutil.Log(t))
		if b := testutil.ReadFile(t, dir, FileName); err != nil ||
			b != string(FlightPlan(p, nil)) {
			t.Errorf("%s: %v, %q", tc.name, err, b)
		}
	}
}

// The record keeps the newest maxRecorded files, a file written again
// as the newest: an older one counts as the pilot's.
func TestRecordPruned(t *testing.T) {
	t.Parallel()

	var r record
	for i := range maxRecorded + 5 {
		r = r.add(fmt.Sprintf("file %d", i), []byte{byte(i)}, nil)
	}

	r = r.add("FILE 24", []byte("again"), nil)

	if len(r.Files) != maxRecorded || r.Files[0].Path != "file 5" ||
		r.Files[maxRecorded-1].Path != "FILE 24" || r.Files[maxRecorded-2].Path != "file 23" {
		t.Errorf("record %+v", r.Files)
	}
}

// A record that can't be written leaves the file saved, and says so.
func TestSaveNotRecorded(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	// A folder where the record would go.
	recordPath := filepath.Join(t.TempDir(), "simbrief-written.json")

	err := os.Mkdir(recordPath, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	err = Save(dir, testPlan(t), nil, recordPath, testutil.Log(t))
	if !errors.Is(err, ErrNotRecorded) {
		t.Errorf("saved: %v", err)
	}

	_, err = os.Stat(filepath.Join(dir, FileName))
	if err != nil {
		t.Error(err)
	}
}

// The route and its alternate are loaded by the aircraft's defaults, as
// SkyDemon loads it for a new route, its first tank's as the planned
// fuel.
func TestFlightPlanDefaults(t *testing.T) {
	t.Parallel()

	p, err := decodeOFP(readFixture(t, "ofp-ifr.json"))
	if err != nil || p.Alternate == nil {
		t.Fatalf("%+v, %v", p, err)
	}

	b := FlightPlan(p, &flightplan.Aircraft{
		Name: "Bonanza", Registration: "N123AB", Defaults: []route.Load{
			{Name: "Pilot", Amount: 80},
			{Name: "Mains", Fuel: true, Amount: 150},
			{Name: "Tips", Fuel: true, Amount: 40},
		},
	})

	routes, _, err := flightplan.ParseRoutes(bytes.NewReader(b), fstest.MapFS{})
	if err != nil || len(routes) != 2 || len(routes[0].Loads) != 3 ||
		len(routes[1].Loads) != 3 ||
		strings.Count(string(b), `Rules="Mixed" PlannedFuel="150.000000">`) != 2 ||
		strings.Count(string(b), `<LoadingPoint Name="Tips" Weight="40.00" />`) != 2 {
		t.Errorf("defaults: %+v, %v\n%s", routes, err, b)
	}
}
