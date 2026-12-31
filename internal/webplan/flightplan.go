package webplan

import (
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// rulesNotTold is what a plan lacks of a route that the pilot has as VFR and
// IFR in SkyDemon, as forms.Plan's Missing would say it: the message has such
// a route as IFR, and which of Y and Z it is, the route doesn't tell.
const rulesNotTold = "flight rules Y or Z (I)"

// mixedByPilot reports whether r is VFR and IFR as the pilot planned it in
// SkyDemon. One made of a SimBrief plan isn't: the page and the app's import
// write every IFR plan so, see flightplan.FormatRoutes, which only the file's
// name tells, see ofSimBrief.
func (r *planned) mixedByPilot() bool {
	return slices.Contains(r.File.Mixed, r.Route.Number) && !ofSimBrief(r.File.Head.Name)
}

// flightPlan answers flightPlan.
func (p *Planner) flightPlan(arg SimBriefLinkArg) (FlightPlan, error) {
	picked, err := p.pickOf(arg.Flight, arg.Picks, arg.Air)
	if err != nil {
		return FlightPlan{}, err
	}

	r := p.formRoute(picked)
	codes := p.planCodes(picked.Route, r)
	now := time.UnixMilli(arg.Now).UTC()

	plan, err := icaoPlan(picked, r, codes, now)
	if err != nil {
		return FlightPlan{}, err
	}

	missing := plan.Missing()
	if picked.Route.mixedByPilot() {
		missing = append(missing, rulesNotTold)
	}

	out := FlightPlan{
		VATSIM: nil, WithoutAlternate: false,
		Message: plan.Message(), Missing: missing,
		Departure: plan.OffBlock.UnixMilli(), EnduranceMin: nil, Aboard: nil,
	}
	if plan.Endurance > 0 {
		out.EnduranceMin = new(int(plan.Endurance / time.Minute))
	}

	if n, known := simbrief.Aboard(r.Loads); known && n > 0 {
		out.Aboard = &n
	}

	out.VATSIM, out.WithoutAlternate, err = vatsimLink(plan, func() (*forms.Plan, error) {
		// Without it, as the app opens the form then.
		shorter := *r
		shorter.Alternates = nil

		return icaoPlan(picked, &shorter, codes, now)
	})

	return out, err
}

// vatsimLink is VATSIM's form filled in with plan, or, where that is too long,
// with the shorter plan, which it reports. nil is a route too long either way.
func vatsimLink(plan *forms.Plan, shorter func() (*forms.Plan, error)) (*string, bool, error) {
	link, err := plan.URL()
	isShorter := errors.Is(err, forms.ErrTooLong) && plan.Alternate != ""

	if isShorter {
		plan, err = shorter()
		if err != nil {
			return nil, false, err
		}

		link, err = plan.URL()
	}

	switch {
	case errors.Is(err, forms.ErrTooLong):
		return nil, false, nil
	case err != nil:
		return nil, false, fmt.Errorf("VATSIM's form: %w", err)
	}

	return &link, isShorter, nil
}

// icaoPlan is the flight plan of r, which is picked as a route, by the codes
// of its points, at the time now: with the time in the air the page shows.
func icaoPlan(
	picked *pick, r *flightplan.Route, codes []string, now time.Time,
) (*forms.Plan, error) {
	plan, err := forms.New(r, nil, codes, now)
	if err != nil {
		return nil, problem(ProblemNoCallsign, err.Error())
	}

	s, err := sumsOf(picked)
	if err != nil {
		return nil, err
	}

	switch own := picked.Route.File.SimBrief; {
	case s.Flown != nil:
		plan.EET = max(time.Duration(s.Minutes)*time.Minute, time.Minute)
	case own != nil && picked.Craft == nil:
		plan.EET = own.Enroute
	}

	leaveAsPicked(&plan, picked)

	return &plan, nil
}

// planCodes are codesOf's, without the numbers of reporting points for VFR,
// e.g. VP205, which only SimBrief knows.
func (p *Planner) planCodes(from *planned, r *flightplan.Route) []string {
	codes := p.codesOf(from, r)
	for i, code := range codes {
		if ident.VFR(code) {
			codes[i] = ""
		}
	}

	return codes
}
