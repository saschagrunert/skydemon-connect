package balancetest

import (
	"math"

	"github.com/saschagrunert/skydemon-connect/internal/balance"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// Case is a made-up flight in one of two made-up aircraft: one for each state
// and each limit, see Cases.
type Case struct {
	Name string
	// Tourer is whether it is flown in the larger one.
	Tourer bool
	// Seats, Rear and Bags are what is on its places, in kg, Fuel in each of
	// its tanks, all of it at the takeoff, and Burned up to the landing.
	Seats, Rear, Bags float64
	Fuel              []float64
	Burned            float64
	// Minutes is how long it takes.
	Minutes int
	// Change is what else is otherwise.
	Change func(f *balance.Flight)
}

// kgPerL is what a litre of the aircraft's fuel weighs.
const kgPerL = 0.72

// Cases are flights whose balance is known, then some without one: the EFB
// app's pages are tested with them, too.
//
//nolint:mnd // made-up figures
func Cases() []Case {
	return []Case{
		{
			Name: "inside", Seats: 157, Bags: 15,
			Fuel: []float64{98.6, 0}, Burned: 15.9, Minutes: 41,
		},
		{
			Name: "near", Seats: 84, Rear: 12, Bags: 137,
			Fuel: []float64{98.6, 0}, Burned: 15.9, Minutes: 41,
		},
		{
			Name: "limit", Seats: 84, Rear: 12, Bags: 146.3,
			Fuel: []float64{98.6, 0}, Burned: 15.9, Minutes: 41,
		},
		{
			Name: "leaves", Tourer: true, Seats: 170, Rear: 140, Bags: 88,
			Fuel: []float64{190, 0}, Burned: 150, Minutes: 205,
		},
		{
			Name: "enters", Tourer: true, Seats: 330, Rear: 70,
			Fuel: []float64{190, 0}, Burned: 150, Minutes: 205,
		},
		{
			Name: "heavy", Seats: 165, Rear: 105, Bags: 15,
			Fuel: []float64{98.6, 0}, Burned: 15.9, Minutes: 41,
		},
		{
			// By the maximum weight, which is below the envelope's top.
			Name: "maximum", Tourer: true, Seats: 170, Rear: 70, Bags: 20,
			Fuel: []float64{190, 0}, Burned: 40, Minutes: 55,
			Change: func(f *balance.Flight) { f.Plane.MaxKg = 1500 },
		},
		{
			Name: "light", Tourer: true, Seats: 70,
			Fuel: []float64{20, 0}, Burned: 15, Minutes: 25,
			Change: func(f *balance.Flight) {
				f.Plane.Limits[0].Kg, f.Plane.Limits[4].Kg = 1140, 1140
			},
		},
		{
			Name: "later", Tourer: true, Seats: 170, Rear: 150, Bags: 80,
			Fuel: []float64{190, 0}, Burned: 88, Minutes: 125,
		},
		{
			Name: "tanks", Tourer: true, Seats: 170, Rear: 150, Bags: 41,
			Fuel: []float64{130, 60}, Burned: 130, Minutes: 178,
		},
		{
			Name: "missing", Seats: 157, Rear: 20,
			Fuel: []float64{98.6, 0}, Burned: 15.9, Minutes: 41,
			Change: func(f *balance.Flight) { f.Plane.ArmsMM[1] = 0 },
		},
		{
			Name: "none", Seats: 157, Rear: 20,
			Fuel: []float64{98.6, 0}, Burned: 15.9, Minutes: 41,
			Change: func(f *balance.Flight) { f.Plane.Limits, f.Plane.LimitsType = nil, "" },
		},
	}
}

// Flight is c's, worked out: its fuel burns at the same rate all along, and
// all of it can be used.
//
//nolint:mnd // made-up figures
func (c *Case) Flight() *balance.Flight {
	plane := &flightplan.Aircraft{
		FuelKgPerL: kgPerL, FuelUnitKnown: true, EmptyKg: 767, EmptyArmMM: 985,
		ArmsMM: []float64{940, 1854, 2410, 1219, 1219},
		Limits: []flightplan.Limit{
			{ArmMM: 890, Kg: 680},
			{ArmMM: 890, Kg: 885},
			{ArmMM: 1000, Kg: 1111},
			{ArmMM: 1200, Kg: 1111},
			{ArmMM: 1200, Kg: 680},
		},
		LimitsType: flightplan.LimitsByArm,
	}
	if c.Tourer {
		plane.EmptyKg, plane.EmptyArmMM = 1060, 2010
		plane.ArmsMM = []float64{2010, 3040, 3800, 1905, 3000}
		plane.Limits = []flightplan.Limit{
			{ArmMM: 1880, Kg: 1100},
			{ArmMM: 1880, Kg: 1300},
			{ArmMM: 2060, Kg: 1655},
			{ArmMM: 2200, Kg: 1655},
			{ArmMM: 2200, Kg: 1100},
		}
	}

	fuel := 0.0
	for _, kg := range c.Fuel {
		fuel += kg
	}

	loads := []route.Load{
		{Name: "Front Seats", Amount: c.Seats},
		{Name: "Rear Seats", Amount: c.Rear},
		{Name: "Baggage", Amount: c.Bags},
		{Name: "Main Tanks", Fuel: true, Amount: c.Fuel[0] / kgPerL},
		{Name: "Aux Tank", Fuel: true, Amount: c.Fuel[1] / kgPerL},
	}

	plane.Defaults = loads
	out := &balance.Flight{
		Plane: plane, Loads: loads, KgPerSaved: kgPerL,
		TakeoffKg: plane.EmptyKg + c.Seats + c.Rear + c.Bags + fuel,
		FuelKg:    fuel, BurnedKg: c.Burned, UsableKg: fuel,
		Fueled: true, Piloted: true, Placed: true,
		MinuteAfter: func(kg float64) int {
			return int(math.Round(min(kg/c.Burned, 1) * float64(c.Minutes)))
		},
		LeftAfter: func(kg float64) float64 { return math.Round((fuel-kg)/kgPerL*10) / 10 },
	}

	if c.Change != nil {
		c.Change(out)
	}

	return out
}
