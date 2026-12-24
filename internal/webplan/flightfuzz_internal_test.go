package webplan

import (
	"fmt"
	"math"
	"math/rand/v2"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// seeded gives the same numbers in each run.
func seeded(a, b uint64) *rand.Rand {
	return rand.New(rand.NewPCG(a, b)) //nolint:gosec // test flights, not secrets
}

// someFlight is a flight of any legs, elevations and performance, odd ones
// among them: also with values missing.
func someFlight(rnd *rand.Rand) ([]leg, [2]int, *route.Performance) {
	either := func(usual, odd float64) float64 {
		if rnd.IntN(12) == 0 {
			return odd
		}

		return usual
	}
	from := func(low, high float64) float64 { return low + (high-low)*rnd.Float64() }

	legs := make([]leg, 1+rnd.IntN(6))
	for i := range legs {
		legs[i] = leg{
			NM:        either(from(0, 60), []float64{0, from(0, 0.2), from(0, 1500)}[rnd.IntN(3)]),
			LevelFt:   500*rnd.IntN(25) + int(either(0, from(-3000, 60000))),
			FromStart: rnd.IntN(2) == 0,
		}
		legs[i].LevelFt = min(max(legs[i].LevelFt, 1), flightplan.MaxLevelFt)
	}

	perf := &route.Performance{
		Cruise: "any", TrueAirspeed: rnd.IntN(2) == 0,
		ClimbFpm: either(from(200, 2500), 0), ClimbFpmCeiling: either(from(0, 400), 0),
		ClimbKIAS: either(from(40, 160), 0),
		ClimbBurn: either(from(5, 400), 0), ClimbBurnCeiling: either(from(5, 400), 0),
		DescentFpm: either(from(200, 2500), from(0, 100)), DescentKIAS: either(from(40, 250), 0),
		DescentBurn: either(from(1, 300), 0),
		CeilingFt:   int(either(from(8000, 45000), from(-10, 500))),
	}

	for i := range 1 + rnd.IntN(4) {
		perf.Entries = append(perf.Entries, route.CruiseEntry{
			LevelFt: 3000 * i, Kt: from(40, 300), Burn: from(5, 400),
		})
	}

	ends := [2]int{
		int(either(from(-50, 3000), from(-2000, 20000))),
		int(either(from(-50, 3000), from(-2000, 20000))),
	}

	return legs, ends, perf
}

// Any flight ends, on a path that never goes back, with its phases adding
// up to it: a few hundred, as each takes thousands of steps, which the race
// detector and the coverage make slow. FuzzFly flies any number.
func TestFlyAny(t *testing.T) {
	t.Parallel()

	rnd := seeded(1, 2)

	for range 600 {
		legs, ends, perf := someFlight(rnd)
		name := fmt.Sprintf("%+v, %v, %+v", legs, ends, *perf)

		got, err := flyLegs(legs, ends[0], ends[1], perf)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}

		checkFlown(t, name, got, legs)
	}
}

// Farther never takes less time or fuel: at one altitude in any aircraft,
// and at several in the golden figures' ones.
func TestFlyFarther(t *testing.T) {
	t.Parallel()

	rnd := seeded(3, 4)
	planes := goldenPlanes(t)

	for i := range 60 {
		legs, ends, perf := someFlight(rnd)

		if i%2 == 0 {
			for j := range legs {
				legs[j].LevelFt = legs[0].LevelFt
			}
		} else {
			perf = goldenPerf(planes[[]string{"D-EXXX", "D-EYYY"}[rnd.IntN(2)]], "65 %")
			ends = [2]int{rnd.IntN(1500), rnd.IntN(1500)}

			for j := range legs {
				legs[j].LevelFt = 2500 + 1000*rnd.IntN(8)
			}
		}

		at := rnd.IntN(len(legs))
		before := PathPoint{}

		for range 20 {
			legs[at].NM += rnd.Float64()

			got, err := flyLegs(legs, ends[0], ends[1], perf)
			if err != nil {
				t.Fatal(err)
			}

			end := got.end()
			if end.Min < before.Min-1e-9 || end.Fuel < before.Fuel-1e-9 {
				t.Fatalf("%+v, %v, %+v:\n%+v after %+v", legs, ends, *perf, end, before)
			}

			before = end
		}
	}
}

func FuzzFly(f *testing.F) {
	f.Add(uint64(1), uint64(2), 20.0, 4500, 197, 384)
	f.Add(uint64(7), uint64(1), 0.0, 99900, -2000, 30000)

	f.Fuzz(func(t *testing.T, seed, more uint64, dist float64, levelFt, from, dest int) {
		legs, _, perf := someFlight(seeded(seed, more))
		legs[0].LevelFt = min(max(levelFt, 1), flightplan.MaxLevelFt)

		// Longer than any leg of SkyDemon's: half around the Earth.
		if dist >= 0 && dist < 10800 {
			legs[0].NM = dist
		}

		got, err := flyLegs(legs, from, dest, perf)
		if err != nil {
			t.Fatal(err)
		}

		checkFlown(t, fmt.Sprintf("%+v, %d, %d, %+v", legs, from, dest, *perf), got, legs)

		if math.Abs(got.TopFt) > flightplan.MaxLevelFt+clearFt {
			t.Fatalf("up to %v ft", got.TopFt)
		}
	})
}

// Any flight's figures as shown add up and are those of its line, in any
// unit, with a little fuel or a lot.
func TestPlanAny(t *testing.T) {
	t.Parallel()

	rnd := seeded(5, 6)
	units := []string{
		flightplan.FuelShownLitres,
		flightplan.FuelShownUSGallons,
		flightplan.FuelShownImperialGallons,
		flightplan.FuelShownKg,
		flightplan.FuelShownLb,
	}

	plane := exampleAircraft(t, exampleDA40)

	for i := range 100 {
		legs, ends, perf := someFlight(rnd)
		for j := range legs {
			legs[j].NM = min(legs[j].NM, 300)
		}

		a := *plane
		a.Flown, a.FuelShown = *perf, units[i%len(units)]
		a.FuelMass = i%len(units) > 2
		a.Cruise = []flightplan.CruiseProfile{{
			Name: "any", TrueAirspeed: perf.TrueAirspeed, Entries: perf.Entries,
		}}

		c := &craft{Head: Aircraft{ID: "a"}, Plane: &a}
		p := New("test")
		p.flights = []*flight{madeFlight(ends, []*craft{c}, madeRoute(c, legs, 150*rnd.Float64()))}

		planOf(t, p, 0, Picks{})
		checkRows(t, rowsFor(t, p, 0, QuestionAltitude, Picks{}))
	}
}
