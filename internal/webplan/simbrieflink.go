package webplan

import (
	"fmt"
	"net/url"
	"regexp"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// simbriefLink answers simbriefLink.
func (p *Planner) simbriefLink(arg SimBriefLinkArg) (SimBriefLink, error) {
	picked, err := p.pickOf(arg.Flight, arg.Picks, arg.Air)
	if err != nil {
		return SimBriefLink{}, err
	}

	return p.linkOf(picked, time.UnixMilli(arg.Now).UTC())
}

// linkOf is SimBrief's dispatch page filled in with picked at the time now,
// as the app's Plan in SimBrief fills it in, see forms.Plan.SimBriefLink.
func (p *Planner) linkOf(picked *pick, now time.Time) (SimBriefLink, error) {
	return p.linkOfRoute(picked, p.formRoute(picked), now)
}

// formRoute is picked as the route a form is filled in with, SimBrief's or
// VATSIM's.
func (p *Planner) formRoute(picked *pick) *flightplan.Route {
	r := picked.asRoute()
	// As counted here, also where the route itself has none.
	r.Loads = picked.Loads

	// It is planned for the time the wind here is of.
	if picked.Air != nil {
		r.Departure = picked.Air.Off.UTC()
	}

	// It is from and to an airfield, as the flight is called, also where its
	// ends are other points beside one.
	for _, end := range []*flightplan.Point{&r.Points[0], &r.Points[len(r.Points)-1]} {
		end.Aerodrome = end.Aerodrome || p.airfield(end).Coded
	}

	if plan := picked.Route.File.SimBrief; plan != nil && picked.Craft == nil {
		// SimBrief's own words for the aircraft it planned with.
		r.Aircraft.Registration, r.Aircraft.Type = plan.Registration, plan.AircraftType
	}

	return r
}

// leaveAsPicked has plan leave when the wind of picked is of: the pilot picked
// that time, so it is this flight's however far ahead, where a route's own a
// day away may be a past flight's.
func leaveAsPicked(plan *forms.Plan, picked *pick) {
	if air := picked.Air; air != nil && air.Off.After(plan.OffBlock) {
		plan.LeaveAt(air.Off)
	}
}

// linkOfRoute is linkOf's of r, which is picked as a route.
func (p *Planner) linkOfRoute(
	picked *pick,
	r *flightplan.Route,
	now time.Time,
) (SimBriefLink, error) {
	plan, err := forms.Draft(r, nil, p.codesOf(picked.Route, r), now)
	if err != nil {
		return SimBriefLink{}, fmt.Errorf("SimBrief's page: %w", err)
	}

	if own := picked.Route.File.SimBrief; own != nil {
		asPlanned(&plan, own, picked.Craft != nil)
	}

	leaveAsPicked(&plan, picked)

	plan.SimBriefPounds = p.pounds(r)
	plan.SimBriefAirframes = p.airframesOf(r.Aircraft.Registration)

	link, left, err := plan.SimBriefLink()
	if err != nil {
		return SimBriefLink{}, problem(ProblemLinkTooLong, err.Error())
	}

	u, err := url.Parse(link)
	if err != nil {
		return SimBriefLink{}, fmt.Errorf("read the link: %w", err)
	}

	sent, out := u.Query(), SimBriefLink{
		URL: link, Left: nil, Level: "", Steps: left.Levels, Departure: nil,
		Planned: plan.OffBlock.Equal(picked.Route.Route.Departure.Truncate(time.Minute)),
	}
	out.Left = leftOut(sent, picked.Cruise != nil, left)

	if level, atFlightLevel := r.PlannedLevel(); level > 0 {
		out.Level = levelText(level, levelUnit(atFlightLevel))
	}

	if sent.Get("date") != "" {
		out.Departure = new(plan.OffBlock.UnixMilli())
	}

	return out, nil
}

// leftOut is what a link has none of, by what is sent in it: of a flight
// that has a power, with what forms.Plan.SimBriefLink left out of it.
func leftOut(sent url.Values, power bool, left forms.SimBriefLeftOut) []LeftOut {
	var out []LeftOut

	// SimBrief plans with a cruise of its own, which its page has no field
	// for that the link could name one of SkyDemon's in.
	if power {
		out = append(out, LeftPower)
	}

	if left.Weights {
		out = append(out, LeftWeights)
	}

	if sent.Get("type") == "" {
		out = append(out, LeftAircraft)
	}

	if sent.Get("orig") == "" || sent.Get("dest") == "" {
		out = append(out, LeftAirfields)
	}

	if left.Alternate {
		out = append(out, LeftAlternate)
	}

	return out
}

// asPlanned gives plan the passengers and the baggage of own, the SimBrief
// plan it is of, which the aircraft in SkyDemon may have no places for, and
// its fuel where there is no aircraft, known, to have it in its tanks.
func asPlanned(plan *forms.Plan, own *simbrief.Plan, known bool) {
	if own.Payload.Known {
		plan.BaggageKg = own.Payload.CargoKg

		if n := own.Payload.Passengers; n > 0 {
			plan.Passengers, plan.BesidesPilot, plan.PassengersKnown = n, n, true
		}
	}

	if own.Fuel.Known && !known {
		plan.FuelKg = own.Fuel.Kg
	}
}

// codesOf are the codes SimBrief knows the points of r by, r being from a
// pick of the route from, and after them its first alternate's, as
// forms.Draft takes them. A SimBrief plan has SimBrief's own; SkyDemon's
// files have none, so the airfields at the ends are looked up, and its
// fixes for IFR, its radio aids and its reporting points' numbers, e.g.
// VP205, are those of names kept, see fixAt and codeOf. Its other points go by
// their coordinates, which SimBrief always takes: it refuses the whole route
// for one name its navigation data lack, as they may a closed radio aid or a
// private airfield of the places read, and a reporting point's name is
// nothing it would know, or worse, another point's.
func (p *Planner) codesOf(from *planned, r *flightplan.Route) []string {
	codes := make([]string, 0, len(r.Points)+1)

	if plan := from.File.SimBrief; plan != nil {
		for i := range plan.Points {
			codes = append(codes, plan.Points[i].Ident)
		}

		if plan.Alternate != nil {
			codes = append(codes, plan.Alternate.Ident)
		}

		return codes
	}

	for i := range r.Points {
		// As SkyDemon has it, which r may have as an airfield, see linkOf.
		codes = append(codes, p.codeOf(&from.Route.Points[i], r.Points[i].Aerodrome))
	}

	for i, last := 1, len(codes)-1; i < last; i++ {
		// The field of an end is sent as that anyway, and forms.Draft tells
		// by its code that such a point is the end once more.
		if r.Points[i].Aerodrome && codes[i] != codes[0] && codes[i] != codes[last] {
			codes[i] = ""
		}
	}

	if len(r.Alternates) > 0 {
		codes = append(codes, p.codeOf(&r.Alternates[0], r.Alternates[0].Aerodrome))
	}

	return codes
}

// icaoCode matches an ICAO code: SimBrief knows no airfield by another one.
var icaoCode = regexp.MustCompile(`^[A-Z]{4}$`)

// codeOf is the code of an airfield, a radio aid or a fix of SkyDemon's, or of
// the airfield beside a point that is taken for it, asField. It is "" for
// another point, or one not known, also for a field of a code that is its
// country's own, e.g. a glider site's, and one that SkyDemon's own files have
// another code for than the places read: these have another field then. A
// radio aid has one only where SkyDemon's own files have it, too.
func (p *Planner) codeOf(point *flightplan.Point, asField bool) string {
	kind := pointKind(point)

	if asField {
		kind = PointAerodrome
	} else if fix := p.fixAt(point); fix != "" {
		return fix
	}

	known := p.places.at(point.Lat, point.Lon, kind)

	switch {
	case known == nil, !isPlace(kind),
		kind == PointAerodrome && !icaoCode.MatchString(known.Code):
		return ""
	case kind != pointKind(point):
		// What SkyDemon's files have is of the point itself.
		return known.Code
	}

	one := p.exported(point, kind)
	if one == nil && kind == PointRadioAid || one != nil && one.Ident != known.Code {
		return ""
	}

	return known.Code
}

// pounds is whether SimBrief gets the weights of r in pounds: as its newest
// open plan has them, else as r suggests.
func (p *Planner) pounds(r *flightplan.Route) bool {
	for _, f := range p.simbriefFiles() {
		if !f.SimBrief.UnitsUnread {
			return f.SimBrief.Pounds
		}
	}

	return forms.PoundsLikely(r)
}

// airframesOf are SimBrief's airframes of the registration, whatever its
// dashes, as the open plans have them, that of the newest first.
func (p *Planner) airframesOf(registration string) []forms.SimBriefAirframe {
	want := ident.PlainRegistration(registration)
	if want == "" {
		return nil
	}

	var out []forms.SimBriefAirframe

	for _, f := range p.simbriefFiles() {
		plan := f.SimBrief
		if ident.PlainRegistration(plan.Registration) != want {
			continue
		}

		one := forms.SimBriefAirframe{
			ID: plan.AirframeID, Type: plan.AirframeType, ICAO: plan.AircraftType, OEWKg: 0,
		}
		if plan.Payload.OEWKnown {
			one.OEWKg = plan.Payload.OEWKg
		}

		out = append(out, one)
	}

	return out
}
