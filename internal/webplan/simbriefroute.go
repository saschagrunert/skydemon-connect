package webplan

import (
	"bytes"
	"cmp"
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// simbriefMade is a SimBrief plan as SkyDemon gets it, see simbriefRoute.
type simbriefMade struct {
	// Data is the .flightplan, in it the whole aircraft where one is
	// taken.
	Data []byte
	// Route is Data's, as flightplan reads it.
	Route *flightplan.Route
	// Craft is the aircraft taken, nil without one.
	Craft *craft
	// Notes are what to tell of how it was made.
	Notes []told
}

// simbriefRoute is plan as the route SkyDemon gets, with the one of crafts
// that is its aircraft: as the app's import makes it, but with the whole
// aircraft in it instead of its name, so that it opens on a tablet that
// doesn't have it. The page has no routes of the pilot's to take the cruise
// profile of: it is the one of powers, those picked by hand last, else the
// closest to SimBrief's cruise.
func simbriefRoute(
	plan *simbrief.Plan, crafts []*craft, powers []MyPower,
) (*simbriefMade, error) {
	// PickCruise notes the cruise in it.
	p := *plan
	taken, notes := matchedCraft(&p, crafts)

	var plane *flightplan.Aircraft

	if taken != nil {
		plane = taken.Plane
		notes = append(notes, comparedNotes(&p, plane)...)
		notes = append(notes, cruiseNotes(&p, plane, powers)...)
		notes = append(notes, loadNotes(&p, plane)...)
	}

	data := simbrief.FlightPlan(&p, plane)

	if taken != nil {
		var err error

		data, err = putAircraft(data, taken.XML)
		if err != nil {
			return nil, err
		}
	}

	routes, skipped, err := flightplan.ParseRoutes(bytes.NewReader(data), nil)
	if err != nil || len(routes) != 1 {
		return nil, fmt.Errorf("read the SimBrief plan's route: %w",
			errors.Join(append(skipped, err, errNoOneRoute)...))
	}

	return &simbriefMade{
		Data: data, Route: &routes[0], Craft: taken, Notes: append(notes, planNotes(&p)...),
	}, nil
}

var errNoOneRoute = errors.New("it isn't one route")

// matchedCraft is the one of crafts that is p's aircraft, nil for none, see
// simbrief.Match, and what to tell of why it is.
func matchedCraft(p *simbrief.Plan, crafts []*craft) (*craft, []told) {
	all := make([]flightplan.Aircraft, 0, len(crafts))
	for _, c := range crafts {
		all = append(all, *c.Plane)
	}

	matched, ok := simbrief.MatchAmong(all, p.Registration, p.AircraftType)
	if !ok {
		return nil, noted(QuestionAircraft, NoteAircraft, noCraftText(p, len(crafts)), true)
	}

	matched.PickWeight(p)

	// Two alike in all their values would give the same route.
	i := slices.IndexFunc(all, func(a flightplan.Aircraft) bool {
		return reflect.DeepEqual(a, matched.Aircraft)
	})

	text, check := matchedText(p, &matched)

	return crafts[i], noted(QuestionAircraft, NoteAircraft, text, check)
}

// plannedAircraft is p's aircraft as a sentence names it, e.g. "D-EXXX of
// type DA40".
func plannedAircraft(p *simbrief.Plan) string {
	registration := prose.OneLineAll(p.Registration)

	switch {
	case p.AircraftType == "":
		return cmp.Or(registration, "an aircraft it doesn't name")
	case registration == "":
		return "an aircraft of type " + p.AircraftType
	}

	return registration + " of type " + p.AircraftType
}

// noCraftText tells that none of the pilot's n aircraft is p's.
func noCraftText(p *simbrief.Plan, n int) string {
	text := "SimBrief planned it for " + plannedAircraft(p)
	if n == 0 {
		return text + ". Open your aircraft from SkyDemon to see time and fuel."
	}

	return text + ", which none of your aircraft here is. Open its file to see time and fuel."
}

// matchedText tells which aircraft was taken for p, why, and whether the
// pilot has to check it: not where it is the only one of SimBrief's
// registration or type and weight.
func matchedText(p *simbrief.Plan, matched *simbrief.Matched) (string, bool) {
	text := "Your " + cmp.Or(simbrief.AircraftName(&matched.Aircraft), "aircraft without a name")
	registration := prose.OneLineAll(matched.Registration)
	among := fmt.Sprintf("of your %d aircraft with the registration %s",
		matched.Registered, registration)

	switch {
	case matched.Registered == 0:
		return text + ", as your only aircraft of type " + p.AircraftType +
			": SimBrief planned it for " + plannedAircraft(p) + ".", true
	case simbrief.OtherType(p, &matched.Aircraft):
		return text + " has SimBrief's registration, but is of type " +
			simbrief.TypeOf(&matched.Aircraft) + ", not " + p.AircraftType + ".", true
	case matched.Registered == 1:
		return text + ", by SimBrief's registration.", false
	case matched.ByWeight:
		return text + ", " + among + " the one whose maximum weight fits SimBrief's.",
			len(matched.Alike) > 1 || !matched.ByType
	case matched.ByType && len(matched.Alike) == 1:
		return text + ", " + among + " the only one of type " + p.AircraftType + ".", false
	case matched.ByModel:
		return text + ", " + among + " the one closest to SimBrief's type " + p.AircraftType + ".", true
	case matched.ByType:
		return fmt.Sprintf("%s, %s the first of %d of type %s.",
			text, among, len(matched.Alike), p.AircraftType), true
	}

	return text + ", " + among + " the first.", true
}

// comparedNotes tell how the pilot's SimBrief airframe differs from plane,
// see simbrief.Compare, in the weight or in the airspeed.
func comparedNotes(p *simbrief.Plan, plane *flightplan.Aircraft) []told {
	text, _ := simbrief.Compare(p, plane)

	code := NoteWeight
	if strings.Contains(text, "cruise airspeed") {
		code = NoteCruise
	}

	return noted(QuestionAircraft, code, text, true)
}

// cruiseNotes pick the cruise profile of plane for p, see pickCruise, and tell
// which: with a code of its own where the pilot's own pick led to it, as the
// page has SimBrief's airspeed and burn to look for a reason in.
func cruiseNotes(p *simbrief.Plan, plane *flightplan.Aircraft, powers []MyPower) []told {
	text, byPilot := pickCruise(p, plane, powers)
	if text != "" && p.Cruise.Profile == "" {
		return noted(
			QuestionPower,
			NoteCruise,
			"SimBrief's plan gives no cruise airspeed, so your "+
				"aircraft's first cruise profile is taken.",
			true,
		)
	}

	code := NoteCruise
	if byPilot {
		code = NotePower
	}

	return noted(QuestionPower, code, inPageUnits(text), false)
}

// loadNotes tell what of p's fuel and payload plane takes. More than the
// one sentence that all of it does is something to check.
func loadNotes(p *simbrief.Plan, plane *flightplan.Aircraft) []told {
	_, text := simbrief.Loads(p, plane)
	whole := strings.HasPrefix(text, " Fuel and payload from SimBrief:") &&
		!strings.Contains(text, ". ")

	return noted(QuestionAircraft, NoteFuel, inPageUnits(text), !whole)
}

// inPageUnits is a text of the app's with the page's word for its unit of
// fuel, see unitWord.
func inPageUnits(text string) string { return strings.ReplaceAll(text, " US gal", " gal") }

// planNotes are what to tell of p whatever its aircraft, but for its age,
// see ageNote.
func planNotes(p *simbrief.Plan) []told {
	var out []told

	if proc := p.Procedures.String(); proc != "" {
		// Where they join the route, not only "between", as proc may say
		// between which points either goes itself.
		isnt := " aren't in the route: it has the points from where the SID ends to where " +
			"the STAR begins."

		switch {
		case p.Procedures.STAR == "":
			isnt = " isn't in the route: it has the points from where the SID ends."
		case p.Procedures.SID == "":
			isnt = " isn't in the route: it has the points to where the STAR begins."
		}

		out = noted("", NoteProcedures, "SimBrief's "+proc+isnt, false)
	}

	out = append(out, noted(QuestionAltitude, NoteLevel, p.StepsText(), p.StepsErr != nil)...)

	if alt := p.Alternate; alt != nil {
		out = append(out, noted("", NoteAlternate, "SimBrief's alternate "+
			cmp.Or(alt.Ident, noCode)+" is the route's alternate.", false)...)
	} else if altErr, ok := errors.AsType[*simbrief.AlternateError](p.AlternateErr); ok {
		out = append(out, noted("", NoteAlternate, "The alternate "+cmp.Or(altErr.Ident, noCode)+
			" is left out: "+prose.FullStop(altErr.Err), true)...)
	}

	return out
}

// noCode is ICAO's code for an aerodrome without one.
const noCode = "ZZZZ"

// noted is a note of the text, with no space around it, none for "", and
// what it is of, see told.
func noted(about Question, code NoteCode, text string, check bool) []told {
	text = strings.TrimSpace(text)
	if text == "" {
		return nil
	}

	return []told{{Code: code, Text: text, Check: check, Of: about}}
}
