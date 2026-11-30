package simbrief

import (
	"bytes"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

func TestPosition(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		lat, lon float64
		want     string
	}{
		{50.865917, 7.142744, "N505157.30 E0070833.88"},
		{0, 0, "N000000.00 E0000000.00"},
		{-33.946111, -118.408333, "S335646.00 W1182430.00"},
		{90, 180, "N900000.00 E1800000.00"},
		// Seconds rounded up to the next minute and degree.
		{50.9999999, 6.9999999, "N510000.00 E0070000.00"},
	} {
		if got := Position(tc.lat, tc.lon); got != tc.want {
			t.Errorf("%v %v: %s, want %s", tc.lat, tc.lon, got, tc.want)
		}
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

// The file reads back as the plan's points, types and level, IFR or
// VFR, with the aircraft it refers to found in SkyDemon's folder, as
// ParseWithAircraft finds a route's aircraft.
func TestFlightPlanRoundTrip(t *testing.T) {
	t.Parallel()

	p := testPlan(t)

	for _, tc := range []struct {
		name     string
		vfr      bool
		aircraft *flightplan.Aircraft
	}{
		{"VFR, no aircraft", true, nil},
		{"IFR, aircraft", false, &flightplan.Aircraft{Name: "Diamond DA40D", Registration: "D-EXXX"}},
	} {
		p.VFR = tc.vfr
		b := FlightPlan(p, tc.aircraft)

		r, err := flightplan.ParseWithAircraft(bytes.NewReader(b), testAircraft())
		if err != nil {
			t.Fatalf("%s: %v\n%s", tc.name, err, b)
		}

		if len(r.Points) != len(p.Points) || r.VFR != tc.vfr || r.LevelFt != p.LevelFt ||
			r.FlightLevel {
			t.Fatalf("%s: %+v", tc.name, r)
		}

		for i, pt := range r.Points {
			want := p.Points[i]
			// SkyDemon's hundredth of a second.
			if math.Abs(pt.Lat-want.Lat) > 1.0/360000 || math.Abs(pt.Lon-want.Lon) > 1.0/360000 ||
				pt.Type != want.Type || i > 0 && (pt.LevelFt != p.LevelFt || pt.LevelAtEnd) {
				t.Errorf("%s: point %d %+v, want %+v", tc.name, i, pt, want)
			}
		}

		switch {
		case tc.aircraft == nil && (r.AircraftReferred || r.Aircraft.Registration != ""):
			t.Errorf("%s: aircraft %+v", tc.name, r.Aircraft)
		case tc.aircraft != nil && (r.AircraftFile != "renamed.aircraft" ||
			r.Aircraft.Type != "DA40"):
			t.Errorf("%s: aircraft %+v from %q, %v", tc.name, r.Aircraft, r.AircraftFile,
				r.AircraftErr)
		}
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
    <RhumbLineRoute To="N503338.00 E0071029.00" ToType="Unknown" Level="3500" LevelChange="B" />
    <RhumbLineRoute To="N504921.60 E0063811.50" ToType="RadioAid" Level="3500" LevelChange="B" />
    <RhumbLineRoute To="N511349.30 E0063016.20" ToType="Aerodrome" Level="3500" LevelChange="B" />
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
}

// The aircraft's name and registration are escaped.
func TestFlightPlanEscapes(t *testing.T) {
	t.Parallel()

	b := FlightPlan(testPlan(t), &flightplan.Aircraft{Name: `A "B" & <C>`, Registration: "D-E"})

	r, err := flightplan.Parse(bytes.NewReader(b))
	if err != nil || r.Aircraft.Name != `A "B" & <C>` || r.Aircraft.Registration != "D-E" {
		t.Errorf("%+v, %v\n%s", r.Aircraft, err, b)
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

	name, err := Save(dir, p, nil, "")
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

		name, err := Save(dir, p, nil, recordPath)
		if err != nil || name != want {
			t.Fatalf("saved %q, %v, want %q", name, err, want)
		}
	}

	save("SimBrief EDDK-EDLN.flightplan")
	save("SimBrief EDDK-EDLN.flightplan") // the import again

	// The pilot saved it in SkyDemon: it is theirs now.
	first := filepath.Join(dir, "SimBrief EDDK-EDLN.flightplan")
	saved := []byte(declaration + "<DivelementsFlightPlanner />\n")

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
	if err != nil || !bytes.Equal(b, FlightPlan(p, nil)) {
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

	name, err := save(dir, testPlan(t), nil, recordPath, before)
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

	name, err := Save(dir, testPlan(t), nil, "")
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
			FlightPlan(p, nil), 0o600)
		if err == nil && tc.data != nil {
			err = os.WriteFile(recordPath, tc.data, 0o600)
		}

		if err != nil {
			t.Fatal(err)
		}

		name, err := Save(dir, p, nil, recordPath)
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
		r = r.add(fmt.Sprintf("file %d", i), []byte{byte(i)})
	}

	r = r.add("FILE 24", []byte("again"))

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

	name, err := Save(dir, testPlan(t), nil, recordPath)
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

	for n := 1; n <= maxCopies; n++ {
		name := "SimBrief EDDK-EDLN" + ext
		if n > 1 {
			name = fmt.Sprintf("SimBrief EDDK-EDLN (%d)%s", n, ext)
		}

		err := os.WriteFile(filepath.Join(dir, name), []byte("x"), 0o600)
		if err != nil {
			t.Fatal(err)
		}
	}

	_, err := Save(dir, p, nil, "")
	if !errors.Is(err, errNoFreeName) {
		t.Errorf("all taken: %v", err)
	}

	_, err = Save(filepath.Join(dir, "gone"), p, nil, "")
	if err == nil {
		t.Error("no folder: no error")
	}
}
