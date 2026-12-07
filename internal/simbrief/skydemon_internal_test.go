package simbrief

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// testHooks are save's hooks of before, the record written as Save
// writes it.
func testHooks(before func(string)) saveHooks {
	return saveHooks{
		before: func(path string) error {
			before(path)

			return nil
		},
		write: record.write,
	}
}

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

	got := string(FlightPlan(testPlan(t), nil, nil, nil))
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
	got = string(FlightPlan(testPlan(t), &route.Aircraft{
		Name: "Diamond DA40D", Registration: "D-EXXX", Type: "DA40",
	}, nil, nil))
	want = strings.Replace(want, "<DivelementsFlightPlanner>\n", "<DivelementsFlightPlanner>\n"+
		`  <AircraftReference Name="Diamond DA40D" Registration="D-EXXX" />`+"\n", 1)

	if got != want {
		t.Errorf("with the aircraft\n%s", got)
	}

	// Above the transition altitude, a flight level.
	p := testPlan(t)
	p.LevelFt, p.FlightLevel = 7500, true
	got = string(FlightPlan(p, nil, nil, nil))
	want = strings.Replace(strings.Replace(want,
		`  <AircraftReference Name="Diamond DA40D" Registration="D-EXXX" />`+"\n", "", 1),
		`Level="3500"`, `Level="FL75"`, 1)

	if got != want {
		t.Errorf("at a flight level\n%s", got)
	}
}

// An alternate is the file's second route, after the plan's, from the
// destination at its own level, with its own weight and balance, sharing
// the aircraft; the plan's stays the first, which the route server hands
// out at the departure.
func TestFlightPlanAlternate(t *testing.T) {
	t.Parallel()

	p, err := decodeOFP(readFixture(t, "ofp-ifr.json"))
	if err != nil || p.Alternate == nil {
		t.Fatalf("%+v, %v", p, err)
	}

	loads := []route.Load{{Name: "Main", Fuel: true, Amount: 200}, {Name: "Pilot", Amount: 80}}
	altLoads := []route.Load{{Name: "Main", Fuel: true, Amount: 90}, {Name: "Pilot", Amount: 80}}
	b := FlightPlan(p, &route.Aircraft{Name: "Bonanza", Registration: "N123AB"}, loads, altLoads)

	text := string(b)
	if strings.Count(text, "<AircraftReference ") != 1 ||
		strings.Count(text, "<PrimaryRoute ") != 1 || strings.Count(text, "<Route ") != 1 {
		t.Errorf("file\n%s", b)
	}

	routes, skipped, err := flightplan.ParseRoutes(bytes.NewReader(b), fstest.MapFS{})
	if err != nil || len(skipped) != 0 || len(routes) != 2 {
		t.Fatalf("%+v, %v, %v\n%s", routes, skipped, err, b)
	}

	main, alt := routes[0], routes[1]
	if len(main.Points) != len(p.Points) || main.LevelFt != 33000 || !main.FlightLevel ||
		main.VFR || main.Loads[0].Amount != 200 {
		t.Errorf("main %+v", main)
	}

	if len(alt.Points) != 3 || alt.LevelFt != 9000 || alt.FlightLevel || alt.VFR ||
		alt.Points[0].Lat != main.Points[len(main.Points)-1].Lat || alt.Loads[0].Amount != 90 ||
		alt.Points[1].LevelFt != 9000 || alt.Aircraft.Registration != "N123AB" {
		t.Errorf("alternate %+v", alt)
	}

	// Without an alternate, the plan's route alone, as Format writes it.
	p.Alternate = nil
	if got := FlightPlan(p, nil, loads, altLoads); bytes.Contains(got, []byte("<Route ")) {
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

func TestFileBase(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		origin, destination, want string
	}{
		{"EDDK", "EDLN", "SimBrief EDDK-EDLN"},
		{"eddk", "EDDK", "SimBrief EDDK-EDDK"},
		{`..\x/:*`, "", "SimBrief X-ZZZZ"},
		{"::", "EDDM", "SimBrief ZZZZ-EDDM"},
		{"EDDK", " ", "SimBrief EDDK-ZZZZ"},
	} {
		got := fileBase(&Plan{Origin: tc.origin, Destination: tc.destination})
		if got != tc.want {
			t.Errorf("%q %q: %q, want %q", tc.origin, tc.destination, got, tc.want)
		}
	}
}

// An OFP whose origin and destination have no ICAO codes, e.g. a field
// without one, is saved as ZZZZ to ZZZZ, as a flight plan names them.
func TestSaveWithoutCodes(t *testing.T) {
	t.Parallel()

	ofp := strings.NewReplacer(`"icao_code": "EDDK"`, `"icao_code": ""`,
		`"icao_code": "EDLN"`, `"icao_code": " "`).Replace(string(readFixture(t, "ofp.json")))

	p, err := decodeOFP([]byte(ofp))
	if err != nil {
		t.Fatal(err)
	}

	if p.Origin != "" || p.Destination != "" {
		t.Fatalf("codes %q, %q", p.Origin, p.Destination)
	}

	dir := t.TempDir()

	name, err := Save(dir, p, nil, nil, nil, "", testutil.Log(t))
	if err != nil || name != "SimBrief ZZZZ-ZZZZ.flightplan" {
		t.Fatalf("saved as %q: %v", name, err)
	}

	_, err = os.Stat(filepath.Join(dir, name))
	if err != nil {
		t.Error(err)
	}
}

// A file the record has, unchanged, is replaced; any other is kept, and
// the next name taken.
func TestSave(t *testing.T) {
	t.Parallel()

	dir, recordPath := t.TempDir(), filepath.Join(t.TempDir(), "app", "simbrief-written.json")
	p := testPlan(t)

	save := func(want string) {
		t.Helper()

		name, err := Save(dir, p, nil, nil, nil, recordPath, testutil.Log(t))
		if err != nil || name != want {
			t.Fatalf("saved %q, %v, want %q", name, err, want)
		}
	}

	save("SimBrief EDDK-EDLN.flightplan")
	save("SimBrief EDDK-EDLN.flightplan") // the import again

	// The pilot saved it in SkyDemon: it is theirs now.
	first := filepath.Join(dir, "SimBrief EDDK-EDLN.flightplan")
	saved := []byte(`<?xml version="1.0" encoding="utf-8"?>` + "\n<DivelementsFlightPlanner />\n")

	err := os.WriteFile(first, saved, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	save("SimBrief EDDK-EDLN (2).flightplan")

	p.LevelFt = 4500

	save("SimBrief EDDK-EDLN (2).flightplan")

	b, err := os.ReadFile(first)
	if err != nil || !bytes.Equal(b, saved) {
		t.Errorf("SkyDemon's file changed: %q, %v", b, err)
	}

	second := filepath.Join(dir, "SimBrief EDDK-EDLN (2).flightplan")

	b, err = os.ReadFile(second)
	if err != nil || !bytes.Equal(b, FlightPlan(p, nil, nil, nil)) {
		t.Errorf("second file %q, %v", b, err)
	}

	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 2 {
		t.Errorf("files %v, %v", entries, err)
	}

	// The record has the second file only once, as written last.
	r := readRecord(recordPath)
	if len(r.Files) != 2 || r.Files[1].Path != second || r.Files[1].SHA256 != sum(b) {
		t.Errorf("record %+v", r)
	}
}

// A file another program makes between the look and the write, e.g.
// SkyDemon saving a route of that name, is left alone: the next name is
// taken.
func TestSaveRace(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	recordPath := filepath.Join(t.TempDir(), "simbrief-written.json")
	other := []byte("SkyDemon's")

	made := 0
	before := func(path string) {
		made++
		if made > 1 {
			return
		}

		err := os.WriteFile(path, other, 0o600)
		if err != nil {
			t.Error(err)
		}
	}

	name, err := save(
		dir,
		FlightPlan(testPlan(t), nil, nil, nil),
		"SimBrief EDDK-EDLN",
		nil,
		recordPath,
		testutil.Log(t),
		testHooks(before),
	)
	if err != nil || name != "SimBrief EDDK-EDLN (2).flightplan" || made != 2 {
		t.Fatalf("saved %q, %v, %d files made", name, err, made)
	}

	b, err := os.ReadFile(filepath.Join(dir, "SimBrief EDDK-EDLN.flightplan"))
	if err != nil || !bytes.Equal(b, other) {
		t.Errorf("the other file: %q, %v", b, err)
	}

	// Only the file written is recorded.
	if r := readRecord(recordPath); len(r.Files) != 1 ||
		filepath.Base(r.Files[0].Path) != name {
		t.Errorf("record %+v", r)
	}
}

// A file of the record SkyDemon saves over just as it is replaced, after
// it was looked at, is left as SkyDemon saved it, the next name taken:
// saved before it is moved aside, it goes back; saved once it is aside,
// SkyDemon's keeps the name, and the one aside goes. Nothing is left
// aside.
func TestSaveReplaceRace(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		// at is the call of before that SkyDemon saves at: 1 before the
		// move aside, 2 before the new file.
		at int
	}{
		{"saved before the move", 1},
		{"saved once aside", 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			dir := t.TempDir()
			recordPath := filepath.Join(t.TempDir(), "simbrief-written.json")
			first := filepath.Join(dir, "SimBrief EDDK-EDLN.flightplan")
			p := testPlan(t)

			name, err := Save(dir, p, nil, nil, nil, recordPath, testutil.Log(t))
			if err != nil || name != filepath.Base(first) {
				t.Fatalf("saved %q, %v", name, err)
			}

			saved := []byte("SkyDemon's")
			calls := 0
			before := func(path string) {
				calls++
				if calls != tc.at || path != first {
					return
				}

				err := os.WriteFile(path, saved, 0o600)
				if err != nil {
					t.Error(err)
				}
			}

			p.LevelFt = 4500

			name, err = save(
				dir,
				FlightPlan(p, nil, nil, nil),
				fileBase(p),
				nil,
				recordPath,
				testutil.Log(t),
				testHooks(before),
			)
			if err != nil || name != "SimBrief EDDK-EDLN (2).flightplan" {
				t.Fatalf("saved %q, %v", name, err)
			}

			b, err := os.ReadFile(first)
			if err != nil || !bytes.Equal(b, saved) {
				t.Errorf("SkyDemon's file %q, %v", b, err)
			}

			entries, err := os.ReadDir(dir)
			if err != nil || len(entries) != 2 {
				t.Errorf("files %v, %v", entries, err)
			}
		})
	}
}

// A file of the record that is replaced leaves nothing aside, and one
// deleted just before it is moved aside is written as to a free name.
func TestSaveReplaceGone(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	recordPath := filepath.Join(t.TempDir(), "simbrief-written.json")
	first := filepath.Join(dir, "SimBrief EDDK-EDLN.flightplan")
	p := testPlan(t)

	for range 2 {
		name, err := Save(dir, p, nil, nil, nil, recordPath, testutil.Log(t))
		if err != nil || name != filepath.Base(first) {
			t.Fatalf("saved %q, %v", name, err)
		}
	}

	deleted := false
	before := func(path string) {
		if !deleted {
			deleted = true

			err := os.Remove(path)
			if err != nil {
				t.Error(err)
			}
		}
	}

	p.LevelFt = 4500

	name, err := save(
		dir,
		FlightPlan(p, nil, nil, nil),
		fileBase(p),
		nil,
		recordPath,
		testutil.Log(t),
		testHooks(before),
	)
	if err != nil || name != filepath.Base(first) {
		t.Fatalf("saved %q, %v", name, err)
	}

	b, err := os.ReadFile(first)
	if err != nil || !bytes.Equal(b, FlightPlan(p, nil, nil, nil)) {
		t.Errorf("file %q, %v", b, err)
	}

	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 1 {
		t.Errorf("files %v, %v", entries, err)
	}
}

// A file of the record is replaced by a new file written in full before
// the old one is moved aside: the folder is without the route only for
// the renames, not for the write too, as the route server would hand out
// the route saved before meanwhile. The new file is gone afterwards.
func TestSaveReplaceWrittenFirst(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	recordPath := filepath.Join(t.TempDir(), "simbrief-written.json")
	first := filepath.Join(dir, "SimBrief EDDK-EDLN.flightplan")
	p := testPlan(t)

	name, err := Save(dir, p, nil, nil, nil, recordPath, testutil.Log(t))
	if err != nil || name != filepath.Base(first) {
		t.Fatalf("saved %q, %v", name, err)
	}

	p.LevelFt = 4500
	want := FlightPlan(p, nil, nil, nil)

	calls, ready := 0, false
	before := func(string) {
		calls++
		if calls != 1 {
			return
		}

		// Before the move aside.
		temps, err := filepath.Glob(filepath.Join(dir, "*.tmp"))
		if err != nil || len(temps) != 1 {
			t.Errorf("new files %q, %v", temps, err)

			return
		}

		b, err := os.ReadFile(temps[0])
		ready = err == nil && bytes.Equal(b, want)
	}

	name, err = save(
		dir,
		FlightPlan(p, nil, nil, nil),
		fileBase(p),
		nil,
		recordPath,
		testutil.Log(t),
		testHooks(before),
	)
	if err != nil || name != filepath.Base(first) || calls != 2 || !ready {
		t.Fatalf("saved %q, %v, %d steps, written first %v", name, err, calls, ready)
	}

	b, err := os.ReadFile(first)
	if err != nil || !bytes.Equal(b, want) {
		t.Errorf("file %q, %v", b, err)
	}

	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 1 {
		t.Errorf("files %v, %v", entries, err)
	}
}

// A name that holds something that can't be read, e.g. a file another
// program holds, here a folder and a link to itself, is taken too.
func TestSaveUnreadable(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	err := os.Mkdir(filepath.Join(dir, "SimBrief EDDK-EDLN.flightplan"), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	want := "SimBrief EDDK-EDLN (2).flightplan"

	// Windows makes links only with a privilege.
	loop := filepath.Join(dir, want)
	if os.Symlink(loop, loop) == nil {
		want = "SimBrief EDDK-EDLN (3).flightplan"
	}

	name, err := Save(dir, testPlan(t), nil, nil, nil, "", testutil.Log(t))
	if err != nil || name != want {
		t.Errorf("saved %q, %v, want %q", name, err, want)
	}
}

// Without a record, or with one that can't be read, nothing is replaced.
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

		err := os.WriteFile(filepath.Join(dir, "SimBrief EDDK-EDLN.flightplan"),
			FlightPlan(p, nil, nil, nil), 0o600)
		if err == nil && tc.data != nil {
			err = os.WriteFile(recordPath, tc.data, 0o600)
		}

		if err != nil {
			t.Fatal(err)
		}

		name, err := Save(dir, p, nil, nil, nil, recordPath, testutil.Log(t))
		if err != nil || name != "SimBrief EDDK-EDLN (2).flightplan" {
			t.Errorf("%s: saved %q, %v", tc.name, name, err)
		}
	}
}

// The record keeps the newest maxRecorded files: an older one is never
// replaced.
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

	name, err := Save(dir, testPlan(t), nil, nil, nil, recordPath, testutil.Log(t))
	if !errors.Is(err, ErrNotRecorded) || name != "SimBrief EDDK-EDLN.flightplan" {
		t.Errorf("saved %q, %v", name, err)
	}

	_, err = os.Stat(filepath.Join(dir, name))
	if err != nil {
		t.Error(err)
	}
}

// Once every name holds another file, nothing is written; a folder that
// isn't there is an error.
func TestSaveNoName(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	p := testPlan(t)

	for name := range fileio.Copies("SimBrief EDDK-EDLN", ext) {
		err := os.WriteFile(filepath.Join(dir, name), []byte("x"), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	_, err := Save(dir, p, nil, nil, nil, "", testutil.Log(t))
	if !errors.Is(err, fileio.ErrNoFreeName) {
		t.Errorf("all taken: %v", err)
	}

	_, err = Save(filepath.Join(dir, "gone"), p, nil, nil, nil, "", testutil.Log(t))
	if err == nil {
		t.Error("no folder: no error")
	}
}
