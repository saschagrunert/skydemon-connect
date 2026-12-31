package simbrief

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// overPlan is a plan direct from one of the made-up aerodromes EDXA to
// EDXF to others, a degree of latitude apart, e.g. "AC" for EDXA-EDXC.
func overPlan(places string) *Plan {
	p := &Plan{
		ID: places, Generated: time.Date(2026, 12, 24, 9, 0, 0, 0, time.UTC),
		Origin: "EDX" + places[:1], Destination: "EDX" + places[len(places)-1:],
		LevelFt: 3500, VFR: true,
	}

	for _, place := range places {
		p.Points = append(p.Points, Point{
			Lat: 45 + float64(place-'A'), Lon: 10, Type: route.TypeAerodrome,
		})
	}

	return p
}

// overEnv is the import's file in a Routes folder, with its record.
type overEnv struct {
	t                 *testing.T
	writer            *Writer
	dir, path, record string
}

func newOverEnv(t *testing.T) *overEnv {
	t.Helper()

	dir := t.TempDir()

	return &overEnv{
		t: t, writer: new(Writer), dir: dir, path: filepath.Join(dir, FileName),
		record: filepath.Join(t.TempDir(), "simbrief-written.json"),
	}
}

// imports has the import save the plan between places over what is there.
func (env *overEnv) imports(places string) {
	env.t.Helper()

	err := env.writer.Save(env.dir, overPlan(places), nil, env.record, testutil.Log(env.t))
	if err != nil {
		env.t.Fatal(err)
	}
}

// saves has SkyDemon save file there.
func (env *overEnv) saves(file string) {
	env.t.Helper()

	testutil.WriteFile(env.t, env.path, file)
}

// fileOf is the file SkyDemon has of the route between places.
func fileOf(places string) string { return string(FlightPlan(overPlan(places), nil)) }

// saved is file saved anew in SkyDemon, with another level.
func saved(file string) string { return strings.ReplaceAll(file, `"3500"`, `"4500"`) }

// with is file with the route between places as its second.
func with(file, places string) string {
	points := overPlan(places).Points
	from, to := points[0], points[len(points)-1]

	return strings.Replace(file, "</PrimaryRoute>", `</PrimaryRoute><Route Start="`+
		flightplan.Position(from.Lat, from.Lon)+`" Level="3500"><RhumbLineRoute To="`+
		flightplan.Position(to.Lat, to.Lon)+`" Level="MSL" /></Route>`, 1)
}

// The route of before the import, saved over the plan in SkyDemon, is told
// from the plan changed or extended there, also into a route between the
// same places, and from another route in its file: only where that is
// certain.
func TestSavedOver(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, before, plan, now string
		over                    bool
	}{
		{"the plan", "AB", "CD", fileOf("CD"), false},
		{"the old route", "AB", "CD", fileOf("AB"), true},
		{"saved anew", "AB", "CD", saved(fileOf("AB")), true},
		{"with another point", "AB", "CD", fileOf("AFB"), true},
		{"with a route on", "AB", "CD", with(saved(fileOf("AB")), "BE"), true},
		{"with the plan", "AB", "CD", with(saved(fileOf("AB")), "CD"), false},
		{"the plan changed", "AB", "CD", saved(fileOf("CD")), false},
		{"the plan extended", "AB", "CD", fileOf("CDE"), false},
		{"extended to the old destination", "AB", "AD", fileOf("ADB"), false},
		{"by the plan's way", "AB", "ADC", fileOf("ADB"), false},
		{"another route", "AB", "CD", fileOf("AE"), false},
		{"another start", "AB", "CD", fileOf("EB"), false},
		{"the way back", "AB", "BA", fileOf("AB"), true},
		{"the plan turned round", "AB", "BA", saved(fileOf("AB")), false},
		{"the old route on the plan's way", "ACB", "AC", fileOf("ACB"), true},
		{"the plan extended into it", "ACB", "AC", saved(fileOf("ACB")), false},
		{"the plan to the old destination", "AFB", "AC", fileOf("AB"), false},
		{"by another way", "AFB", "AC", fileOf("AEB"), false},
		{"by part of the old way", "AEFB", "AC", fileOf("AFB"), false},
		{"by the old way", "AFB", "AC", saved(fileOf("AFB")), true},
		{"direct from the plan's start", "AB", "AC", fileOf("AB"), true},
		{"direct, saved anew", "AB", "AC", saved(fileOf("AB")), false},
		{"the plan from the old start", "AFB", "CB", fileOf("AB"), false},
		{"the plan turned round, direct", "AFB", "BEA", fileOf("AB"), false},
		{"the way before the plan's", "AB", "BC", saved(fileOf("AB")), true},
		{"no route", "AB", "CD", "<DivelementsFlightPlanner />", false},
	} {
		env := newOverEnv(t)
		env.saves(fileOf(tc.before))
		env.imports(tc.plan)
		env.saves(tc.now)

		want := ""
		if tc.over {
			want = overPlan(tc.plan).Name()
		}

		if got := env.writer.SavedOver(env.path, env.record); got != want {
			t.Errorf("%s: %q, want %q", tc.name, got, want)
		}

		// The same by the record alone, in the next run of the app.
		if got := new(Writer).SavedOver(env.path, env.record); got != want {
			t.Errorf("%s, by the record: %q, want %q", tc.name, got, want)
		}

		// And without a record, in this one.
		if got := env.writer.SavedOver(env.path, ""); got != want {
			t.Errorf("%s, without a record: %q, want %q", tc.name, got, want)
		}
	}
}

// It is told until the plan is back or a new one is imported, also of a
// plan imported again, whose file held the plan by then, but not of
// another file, nor of one the import wrote first, or one gone.
func TestSavedOverUntil(t *testing.T) {
	t.Parallel()

	env := newOverEnv(t)

	check := func(name, want string) {
		t.Helper()

		if got := env.writer.SavedOver(env.path, env.record); got != want {
			t.Errorf("%s: %q, want %q", name, got, want)
		}
	}

	env.imports("AB")
	env.saves(fileOf("CD"))
	check("nothing there before", "")

	env.saves(fileOf("AB"))
	env.imports("CD")
	env.imports("CD")
	env.saves(saved(fileOf("AB")))
	check("imported again", "EDXC-EDXD")

	if got := env.writer.SavedOver(filepath.Join(env.dir, KeptName), env.record); got != "" {
		t.Errorf("another file: %q", got)
	}

	// Named by the import that wrote it before.
	codes := EndCodes(env.record, env.path)
	if from, to := codes(placeAt("A")), codes(placeAt("B")); from != "EDXA" || to != "EDXB" {
		t.Errorf("the old route from %q to %q", from, to)
	}

	env.saves(fileOf("CD"))
	check("the plan back", "")

	env.saves(fileOf("AB"))
	env.imports("CD")
	check("imported once more", "")

	env.saves(fileOf("EF"))
	env.imports("EF")
	env.saves(fileOf("AB"))
	check("of before the plan before", "")

	err := os.Remove(env.path)
	if err != nil {
		t.Fatal(err)
	}

	check("gone", "")
}

// Of several plans imported in a row, the route SkyDemon has open since
// before the first is told of too, and so is any of them, named by the
// plan there: but not once SkyDemon saved a plan, which it has open then.
func TestSavedOverInARow(t *testing.T) {
	t.Parallel()

	env := newOverEnv(t)

	check := func(name, want string) {
		t.Helper()

		for _, w := range []*Writer{env.writer, new(Writer)} {
			if got := w.SavedOver(env.path, env.record); got != want {
				t.Errorf("%s: %q, want %q", name, got, want)
			}
		}
	}

	env.saves(fileOf("AB"))
	env.imports("CD")
	env.imports("CE")
	check("imported", "")

	env.saves(saved(fileOf("AB")))
	check("the first", "EDXC-EDXE")

	name, err := env.writer.KeepChanges(env.dir, env.record)
	if name != KeptName || err != nil {
		t.Errorf("kept %q, %v", name, err)
	}

	env.saves(fileOf("CD"))
	check("the plan before", "EDXC-EDXE")

	codes := EndCodes(env.record, env.path)
	if from, to := codes(placeAt("C")), codes(placeAt("D")); from != "EDXC" || to != "EDXD" {
		t.Errorf("the plan before from %q to %q", from, to)
	}

	env.imports("CE")
	env.saves(saved(fileOf("CE")))
	env.imports("DF")
	env.saves(fileOf("AB"))
	check("the plan saved since", "")

	for _, places := range []string{"CD", "CE", "CF", "DC"} {
		env.imports(places)
		env.saves(fileOf("AB"))
		check("over "+places, overPlan(places).Name())
		env.saves(fileOf(places))
	}

	env.imports("DE")
	env.saves(fileOf("AB"))
	check("too many plans since", "")
}

// A flight planned anew by the same way, however often, leaves the routes of
// before it told of: only other routes take their places in the record.
func TestSavedOverPlannedAnew(t *testing.T) {
	t.Parallel()

	env := newOverEnv(t)
	env.saves(fileOf("AB"))

	for i := range maxFormers + 1 {
		p := overPlan("CED")
		p.Generated = p.Generated.Add(time.Duration(i) * time.Hour)

		err := env.writer.Save(env.dir, p, nil, env.record, testutil.Log(t))
		if err != nil {
			t.Fatal(err)
		}
	}

	env.saves(saved(fileOf("AB")))

	if got := env.writer.SavedOver(env.path, env.record); got != "EDXC-EDXD" {
		t.Errorf("told of %q", got)
	}
}

// placeAt is the aerodrome of overPlan at place.
func placeAt(place string) *flightplan.Point {
	pt := overPlan(place).Points[0]

	return &flightplan.Point{Lat: pt.Lat, Lon: pt.Lon}
}

// Asked while plans are imported, each another than the one in the file,
// it never takes the plan just written for the route of before.
func TestSavedOverWhileSaving(t *testing.T) {
	t.Parallel()

	const imports = 40

	env := newOverEnv(t)
	env.imports("AB")

	var wg sync.WaitGroup

	done := make(chan struct{})

	wg.Go(func() {
		defer close(done)

		for i := range imports {
			env.imports([]string{"CD", "AB"}[i%2])
		}
	})

	for running := true; running; {
		select {
		case <-done:
			running = false
		default:
		}

		if got := env.writer.SavedOver(env.path, env.record); got != "" {
			t.Errorf("told of %q while importing", got)

			break
		}
	}

	wg.Wait()
}

// The route of before saved over the plan is told from the plan, and kept
// already where the copy made of it before the import is there as it was,
// the same: else, as changed since, or without its copy, it isn't. A copy
// of it is named by its own ends, not the plan's.
func TestOldRoute(t *testing.T) {
	t.Parallel()

	env := newOverEnv(t)
	kept, old := filepath.Join(env.dir, KeptName), saved(fileOf("AB"))

	keep := func() {
		t.Helper()

		name, err := env.writer.KeepChanges(env.dir, env.record)
		if name != KeptName || err != nil {
			t.Fatalf("kept %q, %v", name, err)
		}
	}

	check := func(name string, wantOlder, wantKept bool) {
		t.Helper()

		older, kept := env.writer.OldRoute(env.dir, env.record)
		if older != wantOlder || kept != wantKept {
			t.Errorf("%s: %t, kept %t, want %t, %t", name, older, kept, wantOlder, wantKept)
		}
	}

	env.imports("AB")
	env.saves(old)
	keep()
	env.imports("CD")
	check("the plan", false, false)

	env.saves(old)
	check("the old route", true, true)

	env.saves(strings.ReplaceAll(old, `"4500"`, `"5500"`))
	check("the old route, changed", true, false)

	env.saves(saved(fileOf("CD")))
	check("the plan, changed", false, false)

	env.saves(old)
	keep()

	if from := EndCodes(env.record, kept)(placeAt("A")); from != "EDXA" {
		t.Errorf("the copy's start %q", from)
	}

	testutil.WriteFile(t, kept, fileOf("AB"))
	check("the copy changed", true, false)

	err := os.Remove(kept)
	if err != nil {
		t.Fatal(err)
	}

	check("without the copy", true, false)
}

// The record of plans of many points, imported in a row, stays far below
// what is read of it.
func TestSavedOverLongPlan(t *testing.T) {
	t.Parallel()

	env := newOverEnv(t)
	long := func(places string) *Plan {
		plan := overPlan(places)
		start, dest := plan.Points[0], plan.Points[1]
		plan.Points = []Point{start}

		for i := range maxFixes - len(places) {
			plan.Points = append(plan.Points, Point{Lat: start.Lat, Lon: float64(i) / 10})
		}

		plan.Points = append(plan.Points, dest)

		return plan
	}

	env.saves(fileOf("AB"))

	for i, places := range []string{"CD", "CE", "CF", "DC", "DE", "DF"} {
		err := env.writer.Save(env.dir, long(places), nil, env.record, testutil.Log(t))
		if err != nil {
			t.Fatal(err)
		}

		if i > 0 {
			continue
		}

		imported := testutil.ReadFile(t, env.path)

		env.saves(saved(fileOf("AB")))

		if got := new(Writer).SavedOver(env.path, env.record); got != "EDXC-EDXD" {
			t.Errorf("told of %q", got)
		}

		env.saves(imported)
	}

	info, err := os.Stat(env.record)
	if err != nil || info.Size() > maxRecordFile/4 {
		t.Errorf("record %v, %v", info, err)
	}

	env.saves(saved(string(FlightPlan(long("CE"), nil))))

	if got := new(Writer).SavedOver(env.path, env.record); got != "EDXD-EDXF" {
		t.Errorf("told of %q", got)
	}
}

// Two plans of many points that differ in the last few alone, as by another
// STAR, are told apart: the first one saved over the second isn't that.
func TestSavedOverLateChange(t *testing.T) {
	t.Parallel()

	const (
		points = 60
		moved  = 3
	)

	plan := func(id, star string, off float64) *Plan {
		out := &Plan{
			ID: id, Generated: time.Date(2026, time.December, 24, 9, 0, 0, 0, time.UTC),
			Origin: "EDXA", Destination: "EDXC", LevelFt: 9000, FlightLevel: true,
			Procedures: Procedures{STAR: star, Via: "AAAAA"},
		}

		for i := range points {
			pt := Point{Lat: 45 + float64(i)/5, Lon: 10, Type: route.TypeUnknown}

			switch {
			case i == 0 || i == points-1:
				pt.Type = route.TypeAerodrome
			case i >= points-1-moved:
				pt.Lon += off
			}

			out.Points = append(out.Points, pt)
		}

		return out
	}

	env := newOverEnv(t)
	first, second := plan("1", "STARA1", 0), plan("2", "STARB2", 0.5)

	for _, one := range []*Plan{first, second} {
		err := env.writer.Save(env.dir, one, nil, env.record, testutil.Log(t))
		if err != nil {
			t.Fatal(err)
		}
	}

	if env.writer.last.Before == nil {
		t.Error("the first plan isn't noted as before the second")
	}

	again := saved(string(FlightPlan(first, nil)))
	env.saves(again)

	routes := routesIn([]byte(again))
	if got := env.writer.Planned(env.path, env.record)(&routes[0]).STAR; got != "" {
		t.Errorf("the second plan's STAR %q for the first", got)
	}
}
