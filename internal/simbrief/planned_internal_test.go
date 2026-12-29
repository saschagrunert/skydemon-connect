package simbrief

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// ifrPlan is overPlan for IFR, with a SID and a STAR of its places' names.
func ifrPlan(places string) *Plan {
	p := overPlan(places)
	p.VFR = false
	p.Procedures = Procedures{
		SID:           places + "1A",
		SIDPoints:     wayBy("XX148", "FIRST"),
		Runway:        "26R",
		STAR:          places + "2B",
		Via:           "ENTRY",
		STARPoints:    wayBy("ENTRY", "TTTTT"),
		ArrivalRunway: "08L",
	}

	return p
}

// ifrFile is the file SkyDemon has of ifrPlan.
func ifrFile(places string) string { return string(FlightPlan(ifrPlan(places), nil)) }

// importsIFR has the import save ifrPlan between places.
func (env *overEnv) importsIFR(places string) {
	env.t.Helper()

	err := env.writer.Save(env.dir, ifrPlan(places), nil, env.record, testutil.Log(env.t))
	if err != nil {
		env.t.Fatal(err)
	}
}

// planned is what writer gives the first route of file, in the import's
// file at path, by the record at recordPath.
func (env *overEnv) planned(writer *Writer, path, recordPath, file string) Procedures {
	env.t.Helper()

	return writer.Planned(path, recordPath)(&routesIn([]byte(file))[0])
}

// The plan's SID and STAR are of its flight only, also as the pilot changed
// it: with other levels or points between, but not to or from elsewhere,
// round, extended or as VFR. So in the next run of the app, and without a
// record in this one.
func TestPlanned(t *testing.T) {
	t.Parallel()

	env := newOverEnv(t)
	env.importsIFR("AB")
	env.importsIFR("CD")

	for _, tc := range []struct {
		name, file string
		told       bool
	}{
		{"the plan", ifrFile("CD"), true},
		{"at another level", saved(ifrFile("CD")), true},
		{"by another way", ifrFile("CFD"), true},
		{"as VFR", fileOf("CD"), false},
		{"to elsewhere", ifrFile("CE"), false},
		{"from elsewhere", ifrFile("ED"), false},
		{"extended", ifrFile("CDE"), false},
		{"turned round", ifrFile("DC"), false},
		{"the plan before", ifrFile("AB"), false},
	} {
		want := Procedures{}
		if tc.told {
			want = ifrPlan("CD").Procedures
		}

		if got := env.planned(env.writer, env.path, env.record, tc.file); got != want {
			t.Errorf("%s: %+v, want %+v", tc.name, got, want)
		}

		if got := env.planned(new(Writer), env.path, env.record, tc.file); got != want {
			t.Errorf("%s, by the record: %+v, want %+v", tc.name, got, want)
		}

		if got := env.planned(env.writer, env.path, "", tc.file); got != want {
			t.Errorf("%s, without a record: %+v, want %+v", tc.name, got, want)
		}
	}

	// Another file, no record at all, and the plan of an earlier version.
	other := filepath.Join(env.dir, "Trip.flightplan")
	if got := env.planned(env.writer, other, env.record, ifrFile("CD")); got != (Procedures{}) {
		t.Errorf("another file: %+v", got)
	}

	if got := env.planned(new(Writer), env.path, "", ifrFile("CD")); got != (Procedures{}) {
		t.Errorf("no record: %+v", got)
	}

	record := testutil.ReadFile(t, env.record)
	testutil.WriteFile(t, env.record, strings.ReplaceAll(record, `"procedures"`, `"earlier"`))

	if got := env.planned(new(Writer), env.path, env.record, ifrFile("CD")); got != (Procedures{}) {
		t.Errorf("of an earlier version: %+v", got)
	}
}

// The next plan's take the place of those before, also of a SID or a STAR
// alone, and a plan without either has none, whatever its runways.
func TestPlannedAnew(t *testing.T) {
	t.Parallel()

	env := newOverEnv(t)
	env.importsIFR("AB")

	for _, tc := range []struct {
		name          string
		planned, want Procedures
	}{
		{
			"a SID alone",
			Procedures{SID: "ABCDE3N", ArrivalRunway: "08L"},
			Procedures{SID: "ABCDE3N", ArrivalRunway: "08L"},
		},
		{
			"a STAR alone",
			Procedures{Runway: "26R", STAR: "UVWXY2B"},
			Procedures{Runway: "26R", STAR: "UVWXY2B"},
		},
		{"neither", Procedures{Runway: "26R", ArrivalRunway: "08L"}, Procedures{}},
	} {
		p := ifrPlan("AB")
		p.Procedures = tc.planned

		err := env.writer.Save(env.dir, p, nil, env.record, testutil.Log(t))
		if err != nil {
			t.Fatal(err)
		}

		for run, writer := range map[string]*Writer{"this": env.writer, "the next": new(Writer)} {
			if got := env.planned(writer, env.path, env.record, ifrFile("AB")); got != tc.want {
				t.Errorf("%s, in %s run: %+v, want %+v", tc.name, run, got, tc.want)
			}
		}
	}

	if strings.Contains(testutil.ReadFile(t, env.record), `"procedures"`) {
		t.Error("recorded without any")
	}
}

// An older plan between the same places that SkyDemon still has open, and
// saves over the new one, has none of the new one's, nor has its copy: told
// by the points only one of them has, all of the older one's where the new
// one has none, so that a change of the plan keeps them.
func TestPlannedOlder(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		// plans are imported in a row, then SkyDemon saves now.
		plans []string
		now   string
		told  bool
	}{
		{"the new one", []string{"AFB", "AEB"}, "AEB", true},
		{"the older one", []string{"AFB", "AEB"}, "AFB", false},
		{"by part of its way", []string{"ACFB", "AEB"}, "AFB", false},
		{"of before the older one", []string{"AFB", "ACB", "AEB"}, "AFB", false},
		{"by a point of each", []string{"AFB", "AEB"}, "AEFB", true},
		{"by another point", []string{"AFB", "AEB"}, "ACB", true},
		{"direct", []string{"AFB", "AEB"}, "AB", true},
		{"which the new one shortens", []string{"ACDEB", "ACB"}, "ACDEB", false},
		{"which the new one makes direct", []string{"AFB", "AB"}, "AFB", false},
		{"by part of what the new one leaves out", []string{"ACDEB", "ACB"}, "ACDB", true},
		{"by that and another point", []string{"AEFB", "AEB"}, "ACEFB", true},
		{"the new one, shorter", []string{"AEFB", "AEB"}, "AEB", true},
		{"by the way of a plan to elsewhere", []string{"AFD", "AEB"}, "AFB", true},
		{"the same way", []string{"AEB", "AEB"}, "AEB", true},
		{"planned back as before", []string{"AEB", "AFB", "AEB"}, "AEB", true},
	} {
		env := newOverEnv(t)
		for _, plan := range tc.plans {
			env.importsIFR(plan)
		}

		want := Procedures{}
		if tc.told {
			want = ifrPlan(tc.plans[len(tc.plans)-1]).Procedures
		}

		now := saved(ifrFile(tc.now))
		if got := env.planned(new(Writer), env.path, env.record, now); got != want {
			t.Errorf("%s: %+v, want %+v", tc.name, got, want)
		}

		env.saves(now)

		kept, err := env.writer.KeepChanges(env.dir, env.record)
		if err != nil || kept != KeptName {
			t.Fatalf("%s: kept %q, %v", tc.name, kept, err)
		}

		path := filepath.Join(env.dir, kept)
		if got := env.planned(new(Writer), path, env.record, now); got != want {
			t.Errorf("%s, its copy: %+v, want %+v", tc.name, got, want)
		}
	}
}

// Imported again over what the pilot made of it, the plan's stay on that,
// saved once more, but not on the older plan saved over it.
func TestPlannedAgain(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, now string
		want      Procedures
	}{
		{"the plan changed", "ADB", ifrPlan("AEB").Procedures},
		{"the older one", "ACB", Procedures{}},
	} {
		env := newOverEnv(t)
		env.importsIFR("ACB")
		env.importsIFR("AEB")
		env.saves(saved(ifrFile(tc.now)))
		env.importsIFR("AEB")

		if got := env.planned(env.writer, env.path, env.record, ifrFile(tc.now)); got != tc.want {
			t.Errorf("%s: %+v, want %+v", tc.name, got, tc.want)
		}
	}
}

// The copy KeepChanges keeps of the pilot's changes to the plan is of its
// flight still, once saved in SkyDemon, but not one of a route of before
// the plan.
func TestPlannedCopy(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, places string
		want         Procedures
	}{
		{"the plan changed", "CD", ifrPlan("CD").Procedures},
		{"the route before it", "AB", Procedures{}},
	} {
		env := newOverEnv(t)
		env.importsIFR("AB")
		env.importsIFR("CD")

		changed := saved(ifrFile(tc.places))
		env.saves(changed)

		kept, err := env.writer.KeepChanges(env.dir, env.record)
		if err != nil || kept != KeptName {
			t.Fatalf("%s: kept %q, %v", tc.name, kept, err)
		}

		env.importsIFR("EF")

		path := filepath.Join(env.dir, kept)
		if got := env.planned(new(Writer), path, env.record, changed); got != tc.want {
			t.Errorf("%s: %+v, want %+v", tc.name, got, tc.want)
		}
	}
}
