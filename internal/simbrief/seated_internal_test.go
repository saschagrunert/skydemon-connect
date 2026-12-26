package simbrief

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// seatedPlan is overPlan with two aboard and a bag, and seatedPlane an
// aircraft for them.
func seatedPlan(places string) *Plan {
	p := overPlan(places)
	p.Payload = Payload{Passengers: 2, PassengerKg: 80, CargoKg: 10, Known: true}

	return p
}

func seatedPlane() *flightplan.Aircraft {
	return &flightplan.Aircraft{
		Name: "Test", Registration: "D-EXXX", EmptyKg: 800,
		Defaults: []route.Load{
			{Name: "Pilot", Amount: 75},
			{Name: "Copilot"},
			{Name: "Baggage"},
			{Name: "Fuel", Fuel: true},
		},
		Capacities: []float64{0, 0, 0, 0}, ArmsMM: []float64{1, 1, 2, 1},
	}
}

// importsSeated has the import save seatedPlan between places.
func (env *overEnv) importsSeated(places string) {
	env.t.Helper()

	err := env.writer.Save(env.dir, seatedPlan(places), nil, env.record, testutil.Log(env.t))
	if err != nil {
		env.t.Fatal(err)
	}
}

// seatedIn is what writer says of the first route of file, in the import's
// file at path, loaded as given.
func (env *overEnv) seatedIn(
	writer *Writer, path, file string, plane *flightplan.Aircraft, loads []route.Load,
) (*Plan, bool) {
	env.t.Helper()

	r := routesIn([]byte(file))[0]
	r.Plane, r.Loads = plane, loads

	return writer.Seated(path, env.record)(&r)
}

// The plan says who sits where in its flight only, in the next run of the app
// too, and no longer once the pilot loaded it otherwise.
func TestSeated(t *testing.T) {
	t.Parallel()

	env := newOverEnv(t)
	env.importsSeated("AB")
	env.importsSeated("CD")

	plane := seatedPlane()
	loaded, _ := Loads(seatedPlan("CD"), plane)

	with := func(i int, name string, kg float64) []route.Load {
		out := append([]route.Load(nil), loaded...)
		out[i].Name, out[i].Amount = name, kg

		return out
	}

	for _, tc := range []struct {
		name, file string
		plane      *flightplan.Aircraft
		loads      []route.Load
		plan, ok   bool
	}{
		{"the plan", fileOf("CD"), plane, loaded, true, true},
		{"as SkyDemon rounds it", fileOf("CD"), plane, with(0, "Pilot", 80.004), true, true},
		{"with other fuel", fileOf("CD"), plane, with(3, "Fuel", 50), true, true},
		{"by another way", fileOf("CFD"), plane, loaded, true, true},
		{"without an aircraft", fileOf("CD"), nil, nil, true, true},
		{"loaded otherwise", fileOf("CD"), plane, with(1, "Copilot", 60), false, true},
		{"on another place", fileOf("CD"), plane, with(1, "Rear Seat", 80), false, true},
		{"with one less", fileOf("CD"), plane, with(1, "Copilot", 0), false, true},
		{"to elsewhere", fileOf("CE"), plane, loaded, false, false},
		{"the plan before", fileOf("AB"), plane, loaded, false, false},
	} {
		for run, writer := range map[string]*Writer{"this": env.writer, "the next": new(Writer)} {
			plan, ok := env.seatedIn(writer, env.path, tc.file, tc.plane, tc.loads)
			if (plan != nil) != tc.plan || ok != tc.ok {
				t.Errorf("%s, in %s run: %+v, %v", tc.name, run, plan, ok)
			}

			if plan != nil && plan.Payload != seatedPlan("CD").Payload {
				t.Errorf("%s, in %s run: %+v", tc.name, run, plan.Payload)
			}
		}
	}

	record := testutil.ReadFile(t, env.record)
	testutil.WriteFile(t, env.record, strings.ReplaceAll(record, `"payload"`, `"earlier"`))

	if plan, ok := env.seatedIn(new(Writer), env.path, fileOf("CD"), plane, loaded); ok {
		t.Errorf("of an earlier version: %+v", plan)
	}
}

// Of an older plan between the same places, saved over the new one, nobody
// knows who sits where, nor in the copy kept of it.
func TestSeatedOlder(t *testing.T) {
	t.Parallel()

	for places, want := range map[string]bool{"AEB": true, "AFB": false} {
		env := newOverEnv(t)
		env.importsSeated("AFB")
		env.importsSeated("AEB")

		if plan, ok := env.seatedIn(env.writer, env.path, fileOf(places), nil, nil); ok != want {
			t.Errorf("%s: %+v, %v", places, plan, ok)
		}

		env.saves(saved(fileOf(places)))

		kept, err := env.writer.KeepChanges(env.dir, env.record)
		if err != nil || kept != KeptName {
			t.Fatalf("%s: kept %q, %v", places, kept, err)
		}

		path := filepath.Join(env.dir, kept)
		if plan, ok := env.seatedIn(new(Writer), path, fileOf(places), nil, nil); ok != want {
			t.Errorf("the copy of %s: %+v, %v", places, plan, ok)
		}
	}
}

// The copy KeepChanges keeps of the plan changed has its people, but not one
// of a route of before it.
func TestSeatedCopy(t *testing.T) {
	t.Parallel()

	for places, want := range map[string]bool{"CD": true, "AB": false} {
		env := newOverEnv(t)
		env.importsSeated("AB")
		env.importsSeated("CD")
		env.saves(saved(fileOf(places)))

		kept, err := env.writer.KeepChanges(env.dir, env.record)
		if err != nil || kept != KeptName {
			t.Fatalf("%s: kept %q, %v", places, kept, err)
		}

		path := filepath.Join(env.dir, kept)
		if plan, ok := env.seatedIn(new(Writer), path, fileOf(places), nil, nil); ok != want {
			t.Errorf("%s: %+v, %v", places, plan, ok)
		}
	}
}
