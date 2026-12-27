package webplan

import (
	"math"
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

const (
	// mostMoney is above any rate or price in any currency, as flightplan
	// takes numbers.
	mostMoney = 1e6
	// cents are how fine a cost is.
	cents = 100
)

// isMoney reports whether v can be a rate or a price.
func isMoney(v float64) bool { return v > 0 && v <= mostMoney }

// valid reports whether r is a rate of an aircraft.
func (r *MyRate) valid() bool { return r.Name+r.Registration != "" && isMoney(r.Hourly) }

// valid reports whether f is a price of a fuel, "" for one not known.
func (f *FuelPrice) valid() bool {
	return isMoney(f.Price) &&
		slices.Contains([]string{
			flightplan.FuelShownLitres, flightplan.FuelShownUSGallons,
		}, f.Per) &&
		slices.Contains([]flightplan.FuelKind{
			"", flightplan.FuelDiesel, flightplan.FuelJet, flightplan.FuelAvgas,
			flightplan.FuelMogas,
		}, f.Fuel)
}

// rateOf is what c costs, nil without one.
func (p *Planner) rateOf(c *craft) *Rate {
	if c == nil {
		return nil
	}

	a := c.Plane
	out := &Rate{
		Hourly: a.HourlyCost, WithFuel: !a.CostWithoutFuel, Own: false,
		SkyDemon: a.HourlyCost, SkyDemonWithFuel: !a.CostWithoutFuel,
		Fuel: a.Fuel, Price: 0, Per: flightplan.FuelShownLitres,
	}

	for _, one := range p.mine.Rates {
		if (distances.OwnOf{Name: one.Name, Registration: one.Registration}).
			Is(c.Head.Name, c.Head.Registration) {
			out.Hourly, out.WithFuel, out.Own = one.Hourly, one.WithFuel, true
		}
	}

	for _, one := range p.mine.Prices {
		if one.Fuel == a.Fuel {
			out.Price, out.Per = one.Price, one.Per
		}
	}

	return out
}

// costOf is what s costs, to a cent: its aircraft's rate for the minutes
// shown and, where that is without fuel, what it burns and taxies away, but
// no reserves. It is nil where nothing is counted, and without a rate or the
// price of the fuel.
func (p *Planner) costOf(s *sums) *float64 {
	rate := p.rateOf(s.Pick.Craft)
	if s.Flown == nil || rate == nil || rate.Hourly <= 0 {
		return nil
	}

	cost := rate.Hourly * float64(s.Minutes) / minutesPerHour

	if !rate.WithFuel {
		per := unitsPerSaved(s.Pick.Craft.Plane, rate.Per)
		if rate.Price <= 0 || per <= 0 || s.PerSaved <= 0 {
			return nil
		}

		cost += rate.Price * (s.Taxi + s.Trip) / s.PerSaved * per
	}

	return new(math.Round(cost*cents) / cents)
}

// costOfAll is what all of a trip cost together, nil where that of one isn't
// known.
func (p *Planner) costOfAll(all []*sums) *float64 {
	sum := 0.0

	for _, s := range all {
		cost := p.costOf(s)
		if cost == nil {
			return nil
		}

		sum += *cost
	}

	return new(math.Round(sum*cents) / cents)
}
