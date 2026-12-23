package simbriefimport

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// sbUser is a SimBrief user of the line given.
func sbUser(t *testing.T, line string) simbrief.User {
	t.Helper()

	u, err := simbrief.ParseUser(line)
	if err != nil {
		t.Fatal(err)
	}

	return u
}

// airframePlan is a plan made for an airframe of reg, its Internal ID id
// and SimBrief's type typ, of the ICAO type typ too.
func airframePlan(reg, id, typ string) *simbrief.Plan {
	return &simbrief.Plan{Registration: reg, AirframeID: id, AirframeType: typ, AircraftType: typ}
}

// removeAll removes path, a file or a folder.
func removeAll(t *testing.T, path string) {
	t.Helper()

	err := os.RemoveAll(path)
	if err != nil {
		t.Fatal(err)
	}
}

// newest is the newest airframe a keeps for reg of u, the zero for none.
func newest(a *Airframes, reg string, u simbrief.User) forms.SimBriefAirframe {
	if all := a.Of(reg, u); len(all) > 0 {
		return all[0]
	}

	return forms.SimBriefAirframe{}
}

// An airframe noted is one of its registration, whatever its dashes and
// case, after a restart too, from the file; the newest plan's of its
// model replaces it, also without an ID. Another SimBrief user's isn't
// used.
func TestAirframesRoundTrip(t *testing.T) {
	t.Parallel()

	dir, l := t.TempDir(), testutil.Log(t)
	pilot, other := sbUser(t, "123456"), sbUser(t, "someone")

	a := NewAirframes(dir, l)
	if got := a.Of("D-EXXX", pilot); got != nil {
		t.Errorf("before a plan: %+v", got)
	}

	a.Note(airframePlan("DEXXX", "123456_1582090020", "C182"), pilot)

	want := []forms.SimBriefAirframe{{ID: "123456_1582090020", Type: "C182", ICAO: "C182"}}
	for _, reg := range []string{"D-EXXX", "dexxx", " D EXXX "} {
		if got := a.Of(reg, pilot); !slices.Equal(got, want) {
			t.Errorf("%q: %+v", reg, got)
		}
	}

	if got := NewAirframes(dir, l).Of("D-EXXX", pilot); !slices.Equal(got, want) {
		t.Errorf("after a restart: %+v", got)
	}

	if got := NewAirframes(dir, l).Of("D-EXXX", other); got != nil {
		t.Errorf("another user: %+v", got)
	}

	if got := a.Of("D-EYYY", pilot); got != nil {
		t.Errorf("another registration: %+v", got)
	}

	// The other user's own airframe of it is theirs alone.
	a.Note(airframePlan("D-EXXX", "654321_1", "C172"), other)

	if got := NewAirframes(dir, l).Of("D-EXXX", pilot); !slices.Equal(got, want) {
		t.Errorf("the pilot's, after another user's: %+v", got)
	}

	if got := newest(NewAirframes(dir, l), "D-EXXX", other); got.ID != "654321_1" {
		t.Errorf("the other user's: %+v", got)
	}

	// SimBrief's own airframe of the model, the newest plan's, before
	// the pilot's saved one, which stays known.
	a.Note(airframePlan("D-EXXX", "", "T182"), pilot)

	want = []forms.SimBriefAirframe{{ID: "", Type: "T182", ICAO: "T182"}, want[0]}
	if got := NewAirframes(dir, l).Of("D-EXXX", pilot); !slices.Equal(got, want) {
		t.Errorf("SimBrief's own airframe: %+v", got)
	}

	// One the pilot saved of the model replaces both.
	a.Note(airframePlan("D-EXXX", "123456_1", "C182"), pilot)

	want = []forms.SimBriefAirframe{{ID: "123456_1", Type: "C182", ICAO: "C182"}}
	if got := NewAirframes(dir, l).Of("D-EXXX", pilot); !slices.Equal(got, want) {
		t.Errorf("saved anew: %+v", got)
	}
}

// Airframes of one registration and other models are all kept, newest
// first, e.g. a BE36 and a C182; one of a model kept, by SimBrief's type
// or the ICAO type, or of an ID kept, replaces that one.
func TestAirframesByModel(t *testing.T) {
	t.Parallel()

	dir, l := t.TempDir(), testutil.Log(t)
	pilot := sbUser(t, "pilot")
	a := NewAirframes(dir, l)

	a.Note(airframePlan("D-EXXA", "1_1", "C182"), pilot)
	a.Note(airframePlan("D-EXXA", "1_2", "BE36"), pilot)
	a.Note(&simbrief.Plan{
		Registration: "D-EXXA", AirframeID: "1_3", AirframeType: "C208", AircraftType: "C210",
	}, pilot)

	ids := func() []string {
		all := NewAirframes(dir, l).Of("D-EXXA", pilot)

		out := make([]string, 0, len(all))
		for _, k := range all {
			out = append(out, k.ID+":"+k.Type+"/"+k.ICAO)
		}

		return out
	}

	if got, want := ids(), []string{
		"1_3:C208/C210",
		"1_2:BE36/BE36",
		"1_1:C182/C182",
	}; !slices.Equal(
		got,
		want,
	) {
		t.Errorf("%q, want %q", got, want)
	}

	// Of the C210's ICAO type, and of the BE36's ID; SimBrief's own of
	// the C182's model replaces only one of SimBrief's own.
	a.Note(airframePlan("D-EXXA", "1_4", "C210"), pilot)
	a.Note(airframePlan("D-EXXA", "", "C182"), pilot)
	a.Note(airframePlan("D-EXXA", "", "T182"), pilot)
	a.Note(airframePlan("D-EXXA", "1_2", "BE35"), pilot)

	if got, want := ids(), []string{
		"1_2:BE35/BE35",
		":T182/T182",
		"1_4:C210/C210",
		"1_1:C182/C182",
	}; !slices.Equal(
		got,
		want,
	) {
		t.Errorf("replaced: %q, want %q", got, want)
	}

	// One of no type known replaces only one of none.
	a.Note(airframePlan("D-EXXA", "1_5", ""), pilot)
	a.Note(airframePlan("D-EXXA", "1_6", ""), pilot)

	if got, want := ids(), []string{
		"1_6:/", "1_2:BE35/BE35", ":T182/T182", "1_4:C210/C210", "1_1:C182/C182",
	}; !slices.Equal(got, want) {
		t.Errorf("of no type: %q, want %q", got, want)
	}
}

// Of a plan without a registration, or with neither an ID nor a type, no
// airframe is kept, nor what isn't valid: an ID of more, or a type that
// isn't an ICAO type designator.
func TestAirframesLeftAlone(t *testing.T) {
	t.Parallel()

	dir, l := t.TempDir(), testutil.Log(t)
	pilot := sbUser(t, "pilot")

	a := NewAirframes(dir, l)
	a.Note(nil, pilot)
	a.Note(airframePlan("", "123456_1582090020", "C182"), pilot)
	a.Note(airframePlan("D-EXXX", "", ""), pilot)
	a.Note(airframePlan("D-EXXX", "123456_1&reg=X", "C-182 X"), pilot)
	a.Note(airframePlan("ABCDEFGHIJK", "123456_1582090020", "C182"), pilot)
	a.Note(&simbrief.Plan{Registration: "D-EXXX", AircraftType: "C182"}, pilot)

	if got := a.file.use(dir, l, nil).Airframes; len(got) != 0 {
		t.Errorf("kept %+v", got)
	}

	// One of a valid type alone, the ID not valid.
	a.Note(airframePlan("D-EXXX", "1582090020", "C182"), pilot)

	if got := newest(
		a,
		"D-EXXX",
		pilot,
	); got != (forms.SimBriefAirframe{Type: "C182", ICAO: "C182"}) {
		t.Errorf("%+v", got)
	}

	// One of a valid ID alone, the types not valid.
	a.Note(airframePlan("D-EYYY", "123456_1582090020", "C18234"), pilot)

	if got := newest(a, "D-EYYY", pilot); got != (forms.SimBriefAirframe{ID: "123456_1582090020"}) {
		t.Errorf("%+v", got)
	}

	if got := a.Of("", pilot); got != nil {
		t.Errorf("no registration: %+v", got)
	}
}

// The units of the plan noted last, also one of no airframe, but of one
// whose units can be read, are kept in the file for the next start, of
// its user only; not known before a plan, and without the app's folder.
func TestAirframesUnits(t *testing.T) {
	t.Parallel()

	dir, l := t.TempDir(), testutil.Log(t)
	pilot, other := sbUser(t, "pilot"), sbUser(t, "other")

	check := func(what string, a *Airframes, u simbrief.User, pounds, known bool) {
		t.Helper()

		if gotPounds, gotKnown := a.Pounds(u); gotPounds != pounds || gotKnown != known {
			t.Errorf("%s: pounds %v, known %v", what, gotPounds, gotKnown)
		}
	}

	a := NewAirframes(dir, l)
	check("at first", a, pilot, false, false)

	a.Note(&simbrief.Plan{UnitsUnread: true}, pilot)
	check("unread", a, pilot, false, false)

	a.Note(&simbrief.Plan{Pounds: true}, pilot)
	a.Note(&simbrief.Plan{UnitsUnread: true}, pilot)

	again := NewAirframes(dir, l)
	check("restarted", again, pilot, true, true)
	check("another user", again, other, false, false)

	again.Note(airframePlan("D-EXXX", "123456_1582090020", "C182"), pilot)
	check("kg since", NewAirframes(dir, l), pilot, false, true)
	check("no folder", NewAirframes("", l), pilot, false, false)
}

// An airframe's empty weight is the latest plan's, to the kg, none for
// one not known or more than any aircraft's.
func TestAirframesEmptyWeight(t *testing.T) {
	t.Parallel()

	dir, l := t.TempDir(), testutil.Log(t)
	pilot := sbUser(t, "pilot")

	for _, tc := range []struct {
		payload simbrief.Payload
		want    float64
	}{
		{simbrief.Payload{OEWKg: 985.4, OEWKnown: true}, 985},
		{simbrief.Payload{OEWKg: 985.4}, 0},
		{simbrief.Payload{OEWKg: 2e6, OEWKnown: true}, 0},
		{simbrief.Payload{OEWKg: 900, OEWKnown: true}, 900},
	} {
		plan := airframePlan("D-EXXX", "123456_1", "C182")
		plan.Payload = tc.payload
		NewAirframes(dir, l).Note(plan, pilot)

		if got := newest(NewAirframes(dir, l), "D-EXXX", pilot); got.ID != "123456_1" ||
			got.OEWKg != tc.want {
			t.Errorf("%+v: %+v", tc.payload, got)
		}
	}
}

// Of more than maxAirframes registrations, those seen last are kept, one
// seen again counting as seen then; one the same as the newest isn't
// written again.
func TestAirframesCapped(t *testing.T) {
	t.Parallel()

	dir, l := t.TempDir(), testutil.Log(t)
	pilot := sbUser(t, "pilot")

	a := NewAirframes(dir, l)
	reg := func(i int) string { return fmt.Sprintf("D-E%03d", i) }

	for i := range maxAirframes + 5 {
		a.Note(airframePlan(reg(i), fmt.Sprintf("1_%d", i), "C182"), pilot)

		// The first seen again, before it would go.
		if i == maxAirframes-1 {
			a.Note(airframePlan(reg(0), "1_100", "C182"), pilot)
		}
	}

	b := NewAirframes(dir, l)

	for i := range maxAirframes + 5 {
		got := newest(b, reg(i), pilot)

		switch kept := i > 5; {
		case i == 0 && got.ID != "1_100":
			t.Errorf("%s, seen again: %+v", reg(i), got)
		case i != 0 && kept && got.ID != fmt.Sprintf("1_%d", i):
			t.Errorf("%s: %+v", reg(i), got)
		case i != 0 && !kept && got != (forms.SimBriefAirframe{}):
			t.Errorf("%s kept: %+v", reg(i), got)
		}
	}

	path := filepath.Join(dir, AirframesFile)

	var record airframesRecord

	written, err := os.ReadFile(path)
	if err == nil {
		err = json.Unmarshal(written, &record)
	}

	if err != nil || len(record.Airframes) != maxAirframes || len(written) > 4096 {
		t.Fatalf("%d kept, %d bytes, %v", len(record.Airframes), len(written), err)
	}

	// The newest again isn't written.
	testutil.WriteFile(t, path, "kept")
	a.Note(airframePlan(reg(maxAirframes+4), fmt.Sprintf("1_%d", maxAirframes+4), "C182"), pilot)

	if got := testutil.ReadFile(t, path); got != "kept" {
		t.Errorf("written again: %s", got)
	}
}

// A file that can't be read is logged and noted anew; of one of another
// shape, or from an older or newer version, what is valid is read, the
// rest left out.
func TestAirframesFile(t *testing.T) {
	t.Parallel()

	pilot := sbUser(t, "pilot")
	key := pilot.Key()

	for _, tc := range []struct {
		name, text string
		want       forms.SimBriefAirframe
		logged     bool
	}{
		{"corrupt", `{"airframes":[{"reg":"DEXXX"`, forms.SimBriefAirframe{}, true},
		{"not JSON", "\x00\xff", forms.SimBriefAirframe{}, true},
		{"a list", `[{"reg":"DEXXX"}]`, forms.SimBriefAirframe{}, true},
		{"empty", ``, forms.SimBriefAirframe{}, true},
		{"none", `{}`, forms.SimBriefAirframe{}, false},
		{
			"more fields",
			`{"version":2,"airframes":[{"reg":"DEXXX","user":"` + key +
				`","id":"123456_1582090020","type":"C182","icao":"C82T","name":"Cessna 182T"}]}`,
			forms.SimBriefAirframe{ID: "123456_1582090020", Type: "C182", ICAO: "C82T"},
			false,
		},
		{
			"no user",
			`{"airframes":[{"reg":"DEXXX","id":"123456_1582090020","type":"C182"}]}`,
			forms.SimBriefAirframe{},
			false,
		},
		{
			"not valid",
			`{"airframes":[{"reg":"D-EXXX","user":"` + key + `","id":"1_1"},` +
				`{"reg":"DEXXX","user":"` + key + `","id":"1&reg=X"},` +
				`{"reg":"DEXXX","user":"` + key + `","type":"c182"},` +
				`{"reg":"DEXXX","user":"` + key + `","type":"C182","icao":"C-182"},` +
				`{"reg":"DEXXX","user":"` + key + `"}]}`,
			forms.SimBriefAirframe{},
			false,
		},
		{
			"an ID of more",
			`{"airframes":[{"reg":"DEXXX","user":"` + key + `","id":"1&reg=X"}]}`,
			forms.SimBriefAirframe{},
			false,
		},
		{
			"of another type",
			`{"airframes":[{"reg":"DEXXX","user":"` + key + `","id":7}]}`,
			forms.SimBriefAirframe{},
			true,
		},
		{
			"the newest of several",
			`{"airframes":[{"reg":"DEXXX","user":"` + key + `","id":"1_1"},` +
				`{"reg":"DEXXX","user":"` + key + `","type":"DA40"}]}`,
			forms.SimBriefAirframe{ID: "", Type: "DA40"},
			false,
		},
		{"too big", `{"airframes":[` + strings.Repeat(" ", 5000) + `]}`, forms.SimBriefAirframe{}, true},
	} {
		dir := t.TempDir()
		testutil.WriteFile(t, filepath.Join(dir, AirframesFile), tc.text)

		l, buf := testutil.Logger()
		a := NewAirframes(dir, l)

		if got := newest(a, "D-EXXX", pilot); got != tc.want {
			t.Errorf("%s: %+v, want %+v", tc.name, got, tc.want)
		}

		if logged := buf.String() != ""; logged != tc.logged {
			t.Errorf("%s: log %q", tc.name, buf.String())
		}

		// Noted anew, it is written whole.
		a.Note(airframePlan("D-EYYY", "1_2", "C172"), pilot)

		if got := newest(NewAirframes(dir, l), "D-EYYY", pilot); got.ID != "1_2" {
			t.Errorf("%s: noted anew %+v", tc.name, got)
		}
	}
}

// Without a folder no airframes are kept.
func TestAirframesNoFolder(t *testing.T) {
	t.Parallel()

	pilot := sbUser(t, "pilot")

	a := NewAirframes("", testutil.Log(t))
	a.Note(airframePlan("D-EXXX", "1_1", ""), pilot)

	if got := a.Of("D-EXXX", pilot); got != nil {
		t.Errorf("no folder: %+v", got)
	}
}

// A file that is there but can't be read now is logged and read again,
// not replaced: those noted meanwhile are kept in memory, and added to
// the file's as the newest once it is read.
func TestAirframesNotReadNow(t *testing.T) {
	t.Parallel()

	dir, l := t.TempDir(), testutil.Log(t)
	pilot := sbUser(t, "pilot")

	b := NewAirframes(dir, l)
	b.Note(airframePlan("D-EAAA", "1_1", "C172"), pilot)
	b.Note(airframePlan("D-EBBB", "1_2", "C182"), pilot)

	path := filepath.Join(dir, AirframesFile)
	letGo := testutil.Hold(t, path)

	logger, buf := testutil.Logger()
	a := NewAirframes(dir, logger)
	a.Note(airframePlan("D-EBBB", "1_3", "BE36"), pilot)

	if got := newest(a, "D-EBBB", pilot); got.ID != "1_3" ||
		!strings.Contains(buf.String(), "can't be read now") {
		t.Errorf("not read: %+v, log %q", got, buf.String())
	}

	// Logged once while it stays so.
	a.Note(airframePlan("D-EBBB", "1_3", "BE36"), pilot)

	if n := strings.Count(buf.String(), "can't be read now"); n != 1 {
		t.Errorf("logged %d times: %q", n, buf.String())
	}

	letGo()
	a.Note(airframePlan("D-ECCC", "1_4", "DA40"), pilot)

	// Logged once it can be read again.
	if n := strings.Count(buf.String(), "can be read again"); n != 1 {
		t.Errorf("read again logged %d times: %q", n, buf.String())
	}

	c := NewAirframes(dir, l)
	for reg, want := range map[string]string{"D-EAAA": "1_1", "D-EBBB": "1_3", "D-ECCC": "1_4"} {
		if got := newest(c, reg, pilot); got.ID != want {
			t.Errorf("%s once read: %+v, want %s", reg, got, want)
		}
	}

	if got := c.Of("D-EBBB", pilot); len(got) != 2 {
		t.Errorf("D-EBBB's models: %+v", got)
	}
}

// Those noted while the file couldn't be read are written by Flush once
// it can be, as the app ends, with no Note or Of after it was let go.
func TestAirframesFlush(t *testing.T) {
	t.Parallel()

	dir, l := t.TempDir(), testutil.Log(t)
	pilot := sbUser(t, "pilot")

	NewAirframes(dir, l).Note(airframePlan("D-EAAA", "1_1", "C172"), pilot)

	letGo := testutil.Hold(t, filepath.Join(dir, AirframesFile))
	a := NewAirframes(dir, l)
	a.Note(airframePlan("D-EBBB", "1_2", "C182"), pilot)
	letGo()
	a.Flush()

	b := NewAirframes(dir, l)
	for reg, want := range map[string]string{"D-EAAA": "1_1", "D-EBBB": "1_2"} {
		if got := newest(b, reg, pilot); got.ID != want {
			t.Errorf("%s flushed: %+v, want %s", reg, got, want)
		}
	}

	// Without any noted, the file isn't read as the app ends.
	testutil.WriteFile(t, filepath.Join(dir, AirframesFile), "{")

	quiet, buf := testutil.Logger()
	NewAirframes(dir, quiet).Flush()

	if buf.String() != "" {
		t.Errorf("read without any noted: %s", buf)
	}
}

// One that couldn't be written is logged, kept all the same, and written
// at the next Note, the same as the newest too, or the next Of.
func TestAirframesNotWritten(t *testing.T) {
	t.Parallel()

	pilot := sbUser(t, "pilot")
	plan := airframePlan("D-EXXX", "1_1", "")

	for name, next := range map[string]func(*Airframes){
		"Note": func(a *Airframes) { a.Note(plan, pilot) },
		"Of":   func(a *Airframes) { a.Of("D-EXXX", pilot) },
	} {
		dir := filepath.Join(t.TempDir(), "app")
		l, buf := testutil.Logger()
		a := NewAirframes(dir, l)

		// Read as none, before a file is where the folder should be.
		if got := a.Of("D-EXXX", pilot); got != nil {
			t.Fatalf("before: %+v", got)
		}

		testutil.WriteFile(t, dir, "")
		a.Note(plan, pilot)

		if got := newest(a, "D-EXXX", pilot); got.ID != "1_1" ||
			!strings.Contains(buf.String(), "couldn't note the SimBrief airframe") {
			t.Errorf("unwritable: %+v, log %q", got, buf.String())
		}

		removeAll(t, dir)
		next(a)

		if got := newest(NewAirframes(dir, l), "D-EXXX", pilot); got.ID != "1_1" {
			t.Errorf("written by %s: %+v", name, got)
		}
	}
}

// An airframe the pilot gave another registration is named for the
// newest only.
func TestAirframesRegistered(t *testing.T) {
	t.Parallel()

	dir, l := t.TempDir(), testutil.Log(t)
	pilot := sbUser(t, "pilot")
	a := NewAirframes(dir, l)

	a.Note(airframePlan("D-EXXX", "1_1", "C182"), pilot)
	a.Note(airframePlan("D-EXXX", "1_2", "BE36"), pilot)
	a.Note(airframePlan("D-EYYY", "1_1", "C182"), pilot)

	b := NewAirframes(dir, l)
	if got := b.Of("D-EXXX", pilot); len(got) != 1 || got[0].ID != "1_2" {
		t.Errorf("the old registration: %+v", got)
	}

	if got := newest(b, "D-EYYY", pilot); got.ID != "1_1" {
		t.Errorf("the new registration: %+v", got)
	}
}

// Airframes noted at once are all written: the last write holds what was
// noted last.
func TestAirframesNotedAtOnce(t *testing.T) {
	t.Parallel()

	dir, l := t.TempDir(), testutil.Log(t)
	pilot := sbUser(t, "pilot")
	a := NewAirframes(dir, l)

	const n = 16

	var wg sync.WaitGroup

	for i := range n {
		wg.Go(func() {
			a.Note(airframePlan(fmt.Sprintf("D-E%03d", i), fmt.Sprintf("1_%d", i), "C182"), pilot)
		})
	}

	wg.Wait()

	b := NewAirframes(dir, l)

	for i := range n {
		if got := newest(b, fmt.Sprintf("D-E%03d", i), pilot); got.ID != fmt.Sprintf("1_%d", i) {
			t.Errorf("D-E%03d: %+v", i, got)
		}
	}
}

// Planned in SimBrief and imported again and again, a route keeps its
// passengers, also with the crew in the empty weight of the airframe,
// which the import reads as besides the pilot.
func TestAirframesPassengersRoundTrip(t *testing.T) {
	t.Parallel()

	for _, oew := range []float64{900, 985} {
		imp := newTypeImport(t)
		a, pilot := NewAirframes(t.TempDir(), testutil.Log(t)), sbUser(t, "pilot")

		err := os.WriteFile(filepath.Join(imp.aircraft, "Cessna 182 (D-EXXA).aircraft"), []byte(
			`<Aircraft Name="Cessna 182" Registration="D-EXXA" Type="C182" EmptyWeight="900">`+
				`<LoadingPoints><FuelLoadingPoint Name="Left" DefaultValue="100" />`+
				`<LoadingPoint Name="Pilot" DefaultValue="80" />`+
				`<LoadingPoint Name="Front passenger" DefaultValue="0" />`+
				`<LoadingPoint Name="Rear left" DefaultValue="0" />`+
				`<LoadingPoint Name="Rear right" DefaultValue="0" /></LoadingPoints></Aircraft>`),
			0o600)
		if err != nil {
			t.Fatal(err)
		}

		plan := imp.plan
		plan.Registration, plan.AircraftType, plan.AirframeType = "DEXXA", "C182", "C182"
		plan.AirframeID = "123456_1582090020"
		plan.Payload = simbrief.Payload{
			Passengers: 2, PassengerKg: 80, Known: true, OEWKg: oew, OEWKnown: true,
		}

		aboard := 0

		for i := range 3 {
			text, isErr := imp.s.now(t.Context())
			if isErr {
				t.Fatal(text)
			}

			a.Note(plan, pilot)

			r := imp.saved(t, "round trip")[0]
			if n, _ := simbrief.Aboard(r.Loads); i == 0 {
				aboard = n
			} else if n != aboard {
				t.Errorf("%v kg: %d aboard after %d plans, %d at first", oew, n, i, aboard)
			}

			p, err := forms.Draft(&r, nil, nil, time.Now())
			if err != nil {
				t.Fatal(err)
			}

			p.SimBriefAirframes = a.Of(r.Aircraft.Registration, pilot)

			link, err := p.SimBrief()
			if err != nil || !strings.Contains(link, "&pax=2&") {
				t.Fatalf("%v kg: %s, %v", oew, link, err)
			}
		}

		if want := map[float64]int{900: 2, 985: 3}[oew]; aboard != want {
			t.Errorf("%v kg: %d aboard, want %d", oew, aboard, want)
		}
	}
}
