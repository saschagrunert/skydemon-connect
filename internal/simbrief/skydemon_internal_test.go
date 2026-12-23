package simbrief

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
		// The one found is the only one of the registration.
		registered := 0
		if tc.want != "" {
			registered = 1
		}

		a, found, err := Match(testAircraft(), tc.registration, "")
		if found != (tc.want != "") || a.Name != tc.want || a.ByType ||
			a.Registered != registered {
			t.Errorf("%q: %+v, %v", tc.registration, a, found)
		}

		// The broken file is told, but doesn't hide the others.
		if tc.registration != "" && err == nil {
			t.Errorf("%q: no error for the broken file", tc.registration)
		}
	}

	// Without SkyDemon's folder of aircraft, there is none, and no error.
	_, found, err := Match(os.DirFS(filepath.Join(t.TempDir(), "Aircraft")), "D-EXXX", "DA40")
	if found || err != nil {
		t.Errorf("no folder: %v, %v", found, err)
	}
}

// matchCase is a Match of an aircraft of the registration and the
// type: want, as "Name (Registration)", "" for none, of registered of
// the registration, by the type or by its model.
type matchCase struct {
	registration, icaoType string
	want                   string
	registered             int
	byType, byModel        bool
}

// checkMatch checks Match of the aircraft in dir as tc says.
func checkMatch(t *testing.T, dir fs.FS, tc matchCase) {
	t.Helper()

	what := tc.registration + " " + tc.icaoType

	a, found, err := Match(dir, tc.registration, tc.icaoType)
	if err != nil || found != (tc.want != "") || a.Registered != tc.registered ||
		a.ByType != tc.byType || a.ByModel != tc.byModel {
		t.Errorf("%s: %+v, %v, %v", what, a, found, err)
	}

	if got := a.Name + " (" + a.Registration + ")"; found && got != tc.want {
		t.Errorf("%s: %s, want %s", what, got, tc.want)
	}
}

// testSameRegistration is SkyDemon's folder of aircraft with two of
// D-EXXA, of two types, and another of one of them.
func testSameRegistration() fstest.MapFS {
	return fstest.MapFS{
		"Beechcraft Bonanza (D-EXXA).aircraft": {
			Data: []byte(`<Aircraft Name="Beechcraft Bonanza" Registration="D-EXXA" ` +
				`Type="BE36" />`),
		},
		"Cessna 182 (D-EXXA).aircraft": {
			Data: []byte(`<Aircraft Name="Cessna 182" Registration="D-EXXA" Type="c182" />`),
		},
		"Cessna 182 (D-EXXB).aircraft": {
			Data: []byte(`<Aircraft Name="Cessna 182" Registration="D-EXXB" Type="C182" />`),
		},
		"Diamond DA40 (D-EXXX).aircraft": {
			Data: []byte(`<Aircraft Name="Diamond DA40" Registration="D-EXXX" Type="DA40" />`),
		},
		"Untyped (D-EYYY).aircraft": {
			Data: []byte(`<Aircraft Name="Untyped" Registration="D-EYYY" />`),
		},
	}
}

// Of several aircraft of the registration, the one of the plan's type,
// whatever its case, else the first by its file's name; of none, the
// only one of the type, not one of several.
func TestMatchType(t *testing.T) {
	t.Parallel()

	for _, tc := range []matchCase{
		{"D-EXXA", "C182", "Cessna 182 (D-EXXA)", 2, true, false},
		{"DEXXA", "c182", "Cessna 182 (D-EXXA)", 2, true, false},
		{"D-EXXA", "BE36", "Beechcraft Bonanza (D-EXXA)", 2, true, false},
		// Not by the type: the first by its file's name.
		{"D-EXXA", "", "Beechcraft Bonanza (D-EXXA)", 2, false, false},
		{"D-EXXA", "PA28", "Beechcraft Bonanza (D-EXXA)", 2, false, false},
		{"D-EXXA", "DA40", "Beechcraft Bonanza (D-EXXA)", 2, false, false},
		// One of the registration, of another type: as ever.
		{"D-EXXX", "C182", "Diamond DA40 (D-EXXX)", 1, false, false},
		{"D-EYYY", "C182", "Untyped (D-EYYY)", 1, false, false},
		// None of the registration: the only one of the type.
		{"N040SB", "DA40", "Diamond DA40 (D-EXXX)", 0, true, false},
		{"", "da40", "Diamond DA40 (D-EXXX)", 0, true, false},
		{"N040SB", "BE36", "Beechcraft Bonanza (D-EXXA)", 0, true, false},
		// Of several, or of none, none.
		{"N182SB", "C182", "", 0, false, false},
		{"N040SB", "PA28", "", 0, false, false},
		{"N040SB", "", "", 0, false, false},
		{"", "", "", 0, false, false},
	} {
		checkMatch(t, testSameRegistration(), tc)
	}

	// A file that can't be read may be another of the type: none by
	// the type alone, but by the registration.
	dir := testSameRegistration()
	dir["broken.aircraft"] = &fstest.MapFile{Data: []byte(`<Aircraft`)}

	a, found, err := Match(dir, "N040SB", "DA40")
	if found || err == nil {
		t.Errorf("broken, by the type alone: %+v, %v, %v", a, found, err)
	}

	a, found, err = Match(dir, "D-EXXA", "C182")
	if !found || err == nil || a.Name != "Cessna 182" {
		t.Errorf("broken, by the registration: %+v, %v, %v", a, found, err)
	}

	// Of several of the registration and the type, the first by its
	// file's name.
	dir = testSameRegistration()
	dir["Another 182 (D-EXXA).aircraft"] = &fstest.MapFile{
		Data: []byte(`<Aircraft Name="Another 182" Registration="D-EXXA" Type="C182" />`),
	}

	a, found, err = Match(dir, "D-EXXA", "C182")
	if !found || err != nil || a.Name != "Another 182" || a.Registered != 3 || a.OfType != 2 ||
		!a.ByType {
		t.Errorf("two of the type: %+v, %v, %v", a, found, err)
	}
}

// Types are of one model by a run of at least two digits of one in one
// of the other's, of one maker, by their first letters, else by a run of
// at least three digits alike, also of a name.
func TestSameModel(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		a, b string
		want bool
	}{
		{"C182", "T182", true},
		{"T182", "C182", true},
		{"C182", "C82T", true},
		{"C82T", "C182", true},
		{"C182", "C182", true},
		{"Cessna T182T", "C182", true},
		{"Beechcraft Bonanza G36", "BE36", true},
		{"Bonanza G36", "BE36", true},
		{"PA28", "P28A", true},
		{"Piper PA-28", "PA28", true},
		{"DA40", "DA40NG", true},
		{"DR40", "DR400", true},
		{"BE36", "C182", false},
		{"BE36", "T182", false},
		{"BE36", "C82T", false},
		{"PA28", "PA18", false},
		{"PA28", "C182", false},
		{"PA28", "C208", false},
		// Of other makers, the shorter run in the longer, or of two
		// digits alike, is no model.
		{"C82T", "T182", false},
		{"DA40", "C340", false},
		{"C310", "PA31", false},
		{"BE20", "PA20", false},
		{"Bonanza 20", "PA20", false},
		// A name's maker is of its first word, or of the word with the
		// digits: not a Chieftain's C, nor a Club's.
		{"Piper PA-31 Navajo Chieftain", "C310", false},
		{"Diamond DA40 Club", "C340", false},
		// A digit alone, or none, is no model.
		{"C1", "T1", false},
		{"GLID", "GLID", false},
		{"", "C182", false},
	} {
		if got := SameModel(tc.a, tc.b); got != tc.want {
			t.Errorf("%s %s: %v", tc.a, tc.b, got)
		}
	}
}

// A name's runs of digits are those of at most four digits, not of three
// or more right after a G, nor after a GTN or GNS, as of avionics, nor of
// an engine's power: a Cessna 172 G1000 is no TB10, a DA40 GTN 650 no
// C650, a Cessna 172 (180 hp) no C180, but a Bonanza G36 a BE36, a Baron
// G58 a BE58. A digit alone is no model, also after a G, e.g. G3X's.
func TestNameRuns(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		want []string
	}{
		{"Cessna T182T", []string{"182"}},
		{"Cessna 172 G1000", []string{"172"}},
		{"DA40 NG g1000 G3X", []string{"40", "3"}},
		{"Cessna 172 G500", []string{"172"}},
		{"Beechcraft Bonanza G36", []string{"36"}},
		{"Bonanza 20190", nil},
		{"DA40 NG GTN 650", []string{"40"}},
		{"Cessna 172 GNS530/gtn-750", []string{"172"}},
		{"Cessna 172 (180 hp)", []string{"172"}},
		{"C172 180HP", []string{"172"}},
		{"Cessna 172 180 hpa", []string{"172", "180"}},
		{"AGTN 650", []string{"650"}},
		{"182", []string{"182"}},
		{"", nil},
	} {
		if got := nameRuns(tc.name); !slices.Equal(got, tc.want) {
			t.Errorf("%q: %q, want %q", tc.name, got, tc.want)
		}
	}

	a := &flightplan.Aircraft{}
	a.Name = "Cessna 172 G1000"

	if ofModel(a, "TB10") || !ofModel(a, "C172") {
		t.Errorf("%s: of a TB10's model, or not of a C172's", a.Name)
	}

	for name, typ := range map[string]string{
		"Beechcraft Bonanza G36": "BE36", "Beechcraft Baron G58": "BE58",
		"Piper PA-28": "P28A",
		// Of the maker of a word in lower case, or of the second word.
		"cessna t182t": "C82T", "Asobo C182T": "C82T",
		"DA40 NG GTN 650": "DA40", "Cessna 172 (180 hp)": "C172",
	} {
		a.Name = name
		if !ofModel(a, typ) {
			t.Errorf("%s: not of a %s's model", name, typ)
		}
	}

	for name, typ := range map[string]string{
		"Cessna 172 G3X": "C310", "Cessna 172 G3X Touch": "C340",
		"DA40 NG GTN 650": "C650", "Cessna 172 (180 hp)": "C180",
		// Three digits of another maker's in four digits.
		"Beechcraft 1900D": "C190",
	} {
		a.Name = name
		if ofModel(a, typ) {
			t.Errorf("%s: of a %s's model", name, typ)
		}
	}

	// Of the maker of the name's first word, or of its word with the
	// digits, not of the others.
	a.Type = "PA31"
	a.Name = "Piper PA-31 Navajo Chieftain"

	if ofModel(a, "C310") || !ofModel(a, "PA31") {
		t.Errorf("%s: of a C310's model, or not of a PA31's", a.Name)
	}
}

// A type's or a name's initials are of its first word and of each word
// with a run of digits nameRuns takes.
func TestInitials(t *testing.T) {
	t.Parallel()

	for s, want := range map[string]string{
		"BE36":                         "B",
		"Beechcraft Bonanza G36":       "BG",
		"Piper PA-31 Navajo Chieftain": "PP",
		"Diamond DA40 Club":            "DD",
		"Cessna 172 G1000":             "C",
		"Cessna T182T":                 "CT",
		"":                             "",
	} {
		if got := initials(s); got != want {
			t.Errorf("%q: %q, want %q", s, got, want)
		}
	}
}

// testModels is SkyDemon's folder of aircraft with a Bonanza and a T182
// of D-EXXA, a T182 by its name alone of D-EXXB, as two of D-EXXC, and
// the only T182 of D-EXXD.
func testModels() fstest.MapFS {
	aircraft := func(name, registration, typ string) *fstest.MapFile {
		return &fstest.MapFile{Data: []byte(`<Aircraft Name="` + name + `" Registration="` +
			registration + `" Type="` + typ + `" />`)}
	}

	return fstest.MapFS{
		"Beechcraft Bonanza (D-EXXA).aircraft": aircraft("Beechcraft Bonanza", "D-EXXA", "BE36"),
		"Cessna T182T (D-EXXA).aircraft":       aircraft("Cessna T182T", "D-EXXA", "T182"),
		"Beechcraft Bonanza (D-EXXB).aircraft": aircraft("Beechcraft Bonanza", "D-EXXB", "BE36"),
		"Cessna T182T (D-EXXB).aircraft":       aircraft("Cessna T182T", "D-EXXB", ""),
		"Beechcraft Bonanza (D-EXXC).aircraft": aircraft("Beechcraft Bonanza", "D-EXXC", "BE36"),
		"Cessna 182 (D-EXXC).aircraft":         aircraft("Cessna 182", "D-EXXC", "T182"),
		"Cessna T182T (D-EXXC).aircraft":       aircraft("Cessna T182T", "D-EXXC", "T182"),
		"Cessna T182T (D-EXXD).aircraft":       aircraft("Cessna T182T", "D-EXXD", "T182"),
	}
}

// Of several aircraft of the registration, none of the plan's type, the
// only one of its model, by its type or its name, else the first; of
// none of the registration, one of the type itself only.
func TestMatchModel(t *testing.T) {
	t.Parallel()

	for _, tc := range []matchCase{
		{"D-EXXA", "C182", "Cessna T182T (D-EXXA)", 2, false, true},
		{"D-EXXA", "c82t", "Cessna T182T (D-EXXA)", 2, false, true},
		{"D-EXXA", "T182", "Cessna T182T (D-EXXA)", 2, true, false},
		{"D-EXXA", "BE36", "Beechcraft Bonanza (D-EXXA)", 2, true, false},
		{"D-EXXA", "PA28", "Beechcraft Bonanza (D-EXXA)", 2, false, false},
		{"D-EXXA", "", "Beechcraft Bonanza (D-EXXA)", 2, false, false},
		// By its name alone.
		{"D-EXXB", "C182", "Cessna T182T (D-EXXB)", 2, false, true},
		// Of two of the model, the first.
		{"D-EXXC", "C182", "Beechcraft Bonanza (D-EXXC)", 3, false, false},
		// Of the type itself, the first of it, not the other of its model.
		{"D-EXXC", "T182", "Cessna 182 (D-EXXC)", 3, true, false},
		// One alone of the registration: as ever.
		{"D-EXXD", "BE36", "Cessna T182T (D-EXXD)", 1, false, false},
		// Of none of the registration, not by the model.
		{"N182SB", "C182", "", 0, false, false},
	} {
		checkMatch(t, testModels(), tc)
	}

	// Not even the only one of the model.
	const file = "Cessna T182T (D-EXXD).aircraft"

	only := fstest.MapFS{file: testModels()[file]}

	a, found, err := Match(only, "N182SB", "C182")
	if found || err != nil {
		t.Errorf("by the model alone: %+v, %v, %v", a, found, err)
	}
}

// An aircraft is named by its name and registration, either alone
// without the other, on one line.
func TestAircraftName(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ name, registration, want string }{
		{"Cessna 182", "D-EXXA", "Cessna 182 (D-EXXA)"},
		{"Cessna 182", "", "Cessna 182"},
		{"", "D-EXXA", "D-EXXA"},
		{"", "", ""},
		{" Cessna\n182 ", "D-EXXA\t", "Cessna 182 (D-EXXA)"},
	} {
		a := &flightplan.Aircraft{}
		a.Name, a.Registration = tc.name, tc.registration

		if got := AircraftName(a); got != tc.want {
			t.Errorf("%q %q: %q, want %q", tc.name, tc.registration, got, tc.want)
		}
	}
}

// Each import writes FileName, replacing it, also as the pilot saved it
// since: the record has it once, as written last. A file of the names
// earlier versions wrote, e.g. of the plan's airports, is left as it
// is. Nothing else is left in the folder.
func TestSave(t *testing.T) {
	t.Parallel()

	var writer Writer

	dir, recordPath := t.TempDir(), filepath.Join(t.TempDir(), "app", "simbrief-written.json")
	path := filepath.Join(dir, FileName)

	p, err := decodeOFP(readFixture(t, "ofp-ifr.json"))
	if err != nil {
		t.Fatal(err)
	}

	earlier := filepath.Join(dir, "SimBrief EDDK-EDLN.flightplan")

	err = os.WriteFile(earlier, []byte("an earlier version's"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	save := func(what string) {
		t.Helper()

		err := writer.Save(dir, p, nil, recordPath, testutil.Log(t))
		if err != nil {
			t.Fatalf("%s: %v", what, err)
		}

		b, err := os.ReadFile(path)
		if err != nil || !bytes.Equal(b, FlightPlan(p, nil)) {
			t.Errorf("%s: file %q, %v", what, b, err)
		}

		r := readRecord(recordPath)
		if len(r.Files) != 1 || r.Files[0].Path != path || r.Files[0].SHA256 != sum(b) {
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

	save("saved since")

	b, err := os.ReadFile(earlier)
	if err != nil || string(b) != "an earlier version's" {
		t.Errorf("the earlier version's file %q, %v", b, err)
	}

	got := testutil.Files(t, dir)
	if !slices.Equal(got, []string{filepath.Base(earlier), FileName}) {
		t.Errorf("files %q", got)
	}
}

// A plan's name is of its airports' codes, one that is empty once cleaned
// ZZZZ. Where a route of the import's file starts or ends, the record
// tells the code of the plan's end within a nautical mile, also in an
// entry of an earlier version, once saved in SkyDemon and for a copy of the
// pilot's changes: none elsewhere, for another file, for an airport
// without a code or without a record.
func TestEndCodes(t *testing.T) {
	t.Parallel()

	var writer Writer

	for _, tc := range []struct {
		origin, destination, want string
	}{
		{"EDDK", "EDLN", "EDDK-EDLN"},
		{"eddk", "EDDK", "EDDK-EDDK"},
		{`..\x/:*`, "", "X-ZZZZ"},
		{"::", "EDDM", "ZZZZ-EDDM"},
	} {
		got := (&Plan{Origin: tc.origin, Destination: tc.destination}).Name()
		if got != tc.want {
			t.Errorf("%q %q: %q, want %q", tc.origin, tc.destination, got, tc.want)
		}
	}

	dir, recordPath := t.TempDir(), filepath.Join(t.TempDir(), "simbrief-written.json")
	path, plan := filepath.Join(dir, FileName), testPlan(t)

	err := writer.Save(dir, plan, nil, recordPath, testutil.Log(t))
	if err != nil {
		t.Fatal(err)
	}

	testutil.WriteFile(t, path, "saved in SkyDemon")

	name, err := writer.KeepChanges(dir, recordPath)
	if name != KeptName || err != nil {
		t.Fatalf("kept %q, %v", name, err)
	}

	// changed is the record with each entry changed by change.
	changed := func(change func(e *recorded)) string {
		r := readRecord(recordPath)
		for i := range r.Files {
			change(&r.Files[i])
		}

		other := filepath.Join(t.TempDir(), "simbrief-written.json")

		err := r.write(other)
		if err != nil {
			t.Fatal(err)
		}

		return other
	}

	earlier := changed(func(e *recorded) { e.Name = "SimBrief " + e.Name + " (your changes)" })
	without := changed(func(e *recorded) { e.Name = "ZZZZ-EDLN" })
	noEnds := changed(func(e *recorded) { e.Ends = nil })

	written := parsed(t, FlightPlan(plan, nil))[0].Points
	first, last := written[0], written[len(written)-1]
	north := func(p flightplan.Point, deg float64) flightplan.Point {
		p.Lat += deg

		return p
	}

	// Of 0.6 NM and 1.2 NM.
	const nearDeg, farDeg = 0.01, 0.02

	kept := filepath.Join(dir, KeptName)

	for _, tc := range []struct {
		what, record, path string
		at                 flightplan.Point
		want               string
	}{
		{"the start", recordPath, path, first, "EDDK"},
		{"the end", recordPath, path, last, "EDLN"},
		{"the path in capitals", recordPath, strings.ToUpper(path), first, "EDDK"},
		{"within 1 NM", recordPath, path, north(last, nearDeg), "EDLN"},
		{"beyond 1 NM", recordPath, path, north(last, farDeg), ""},
		{"a point between", recordPath, path, written[1], ""},
		{"a copy", recordPath, kept, last, "EDLN"},
		{"an earlier version's", earlier, path, last, "EDLN"},
		{"without a code", without, path, first, ""},
		{"without a code, the other", without, path, last, "EDLN"},
		{"without ends", noEnds, path, first, ""},
		{"another file", recordPath, filepath.Join(dir, "Mine.flightplan"), first, ""},
		{"no record", filepath.Join(dir, "none.json"), path, first, ""},
		{"none", "", path, first, ""},
	} {
		if got := EndCodes(tc.record, tc.path)(&tc.at); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.what, got, tc.want)
		}
	}

	// As after a write that failed, with the entry before still there, the
	// newest has other ends than the file.
	r := readRecord(recordPath).also(path, nil).named("EDDK-EDDP",
		[]string{flightplan.Position(50.87, 7.14), flightplan.Position(51.42, 12.24)}, "")
	if got := r.endCode(path, &last); got != "EDLN" {
		t.Errorf("after a write that failed: %q", got)
	}
}

// The import's files are told by their names, whatever their case: its own
// and the copies of the pilot's changes.
func TestImported(t *testing.T) {
	t.Parallel()

	for name, want := range map[string]bool{
		FileName:                                 true,
		"simbrief.FLIGHTPLAN":                    true,
		KeptName:                                 true,
		"SimBrief (your changes 2).flightplan":   true,
		"SimBrief (your changes 99).flightplan":  true,
		"SimBrief (your changes 100).flightplan": false,
		"SimBrief EDDK-EDLN.flightplan":          false,
		"SimBrief (1).flightplan":                false,
		"My SimBrief.flightplan":                 false,
	} {
		if got := Imported(filepath.Join("Routes", name)); got != want {
			t.Errorf("%s: %v", name, got)
		}
	}
}

// The record has the file before it is written, keeping the entry of the
// file there before, so that the route server, which may read the file
// at once, finds its airports, and should the write fail, the one there
// is still the import's; once written, the record has the new file
// alone. A folder that isn't there is an error.
func TestSaveRecordedFirst(t *testing.T) {
	t.Parallel()

	var writer Writer

	dir, recordPath := t.TempDir(), filepath.Join(t.TempDir(), "simbrief-written.json")
	path := filepath.Join(dir, FileName)
	p := testPlan(t)

	err := writer.Save(dir, p, nil, recordPath, testutil.Log(t))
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

	err = save(dir, data, "EDDK-EDLN", nil, "", recordPath, testutil.Log(t), write)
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

	err = writer.Save(filepath.Join(dir, "gone"), p, nil, "", testutil.Log(t))
	if err == nil {
		t.Error("no folder: no error")
	}
}

// Without a record, or with one that can't be read, the file is
// replaced all the same.
func TestSaveNoRecord(t *testing.T) {
	t.Parallel()

	var writer Writer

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

		err = writer.Save(dir, p, nil, recordPath, testutil.Log(t))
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

	var writer Writer

	dir := t.TempDir()

	// A folder where the record would go.
	recordPath := filepath.Join(t.TempDir(), "simbrief-written.json")

	err := os.Mkdir(recordPath, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	err = writer.Save(dir, testPlan(t), nil, recordPath, testutil.Log(t))
	if !errors.Is(err, ErrNotRecorded) {
		t.Errorf("saved: %v", err)
	}

	_, err = os.Stat(filepath.Join(dir, FileName))
	if err != nil {
		t.Error(err)
	}
}

// Without SimBrief's fuel and payload, the route is loaded by the
// aircraft's defaults, as SkyDemon loads it for a new route, its first
// tank's as the planned fuel.
func TestFlightPlanDefaults(t *testing.T) {
	t.Parallel()

	p, err := decodeOFP(readFixture(t, "ofp-ifr.json"))
	if err != nil {
		t.Fatal(err)
	}

	p.Fuel, p.Payload = Fuel{}, Payload{}

	b := FlightPlan(p, &flightplan.Aircraft{
		Name: "Bonanza", Registration: "N123AB", Defaults: []route.Load{
			{Name: "Pilot", Amount: 80},
			{Name: "Mains", Fuel: true, Amount: 150},
			{Name: "Tips", Fuel: true, Amount: 40},
		},
	})

	routes, _, err := flightplan.ParseRoutes(bytes.NewReader(b), fstest.MapFS{})
	if err != nil || len(routes) != 1 || len(routes[0].Loads) != 3 ||
		strings.Count(string(b), `Rules="Mixed" PlannedFuel="150.000000">`) != 1 ||
		strings.Count(string(b), `<LoadingPoint Name="Tips" Weight="40.00" />`) != 1 {
		t.Errorf("defaults: %+v, %v\n%s", routes, err, b)
	}
}
