package forms

import (
	"errors"
	"net/url"
	"strconv"
	"strings"
)

// SimBriefURL is SimBrief's dispatch page. It takes a plan in its query,
// which the browser sends to SimBrief as it opens the page, and the
// pilot, signed in to their SimBrief (Navigraph) account, checks it and
// presses Generate: nothing is planned before. Navigraph Charts imports
// the plan from there.
//
//	https://dispatch.simbrief.com/options/custom?orig=EDDK&dest=EDDK&type=DA40&route=EDKB+DCT+NVO
const SimBriefURL = "https://dispatch.simbrief.com/options/custom"

// ErrTooLongSimBrief is SimBrief's when its page's URL would be longer
// than maxURL.
var ErrTooLongSimBrief = errors.New("the route has too many points for SimBrief's dispatch page")

// SimBrief is SimBrief's dispatch page filled in with the plan: the
// departure and destination, the type, the registration, the callsign,
// the passengers, the cruising altitude in feet, also of a flight level,
// the rules, the off-block date and time in UTC, and the route with its
// coordinates to the second. What the plan doesn't know, or SimBrief
// wouldn't take, e.g. ZZZZ, is left out, for the pilot to fill in there.
// ErrTooLongSimBrief when the URL would be longer than maxURL.
//
// reg and pax are as SimBrief's API documentation names them, "Aircraft
// Registration" and "Passengers", e.g. N123XX and 100, UNCONFIRMED on the
// page itself; pax=0, which SimBrief's forum has to plan a random load
// for some, isn't verified either. The cargo isn't given: the
// documentation's example, 5.0, may be thousands of the plan's units, but
// which isn't verified, and a wrong unit is a thousand times off.
func (p *Plan) SimBrief() (string, error) {
	rules := "i"
	if p.VFR {
		rules = "v"
	}

	params := [][2]string{
		{"orig", known(p.Departure)},
		{"dest", known(p.Destination)},
		{"type", known(p.Type)},
		{"reg", p.Registration},
		{"callsign", flightCallsign(p.Callsign)},
		{"pax", count(p.Passengers, p.PassengersKnown)},
		{"fl", positive(p.LevelFt)},
		// UNCONFIRMED: no public SimBrief documentation, neither its
		// Dispatch Redirect Guide nor developers.navigraph.com, lists
		// flightrules. Sent all the same, should SimBrief take it;
		// docs/simbrief.md asks the pilot to check the rules there.
		{"flightrules", rules},
		// The date as 30NOV26.
		{"date", strings.ToUpper(clock(p, "02Jan06"))},
		{"deph", clock(p, "15")},
		{"depm", clock(p, "04")},
		// The route is what lies between orig and dest, without item 15's
		// leading DCT; a direct flight's is DCT.
		{"route", or(strings.TrimPrefix(p.PreciseRoute, "DCT "), "DCT")},
	}

	parts := make([]string, 0, len(params))
	for _, kv := range params {
		if kv[1] != "" {
			// Spaces as +, which the page reads as spaces.
			parts = append(parts, kv[0]+"="+url.QueryEscape(kv[1]))
		}
	}

	u := SimBriefURL + "?" + strings.Join(parts, "&")
	if len(u) > maxURL {
		return "", ErrTooLongSimBrief
	}

	return u, nil
}

// count is n if known, "" otherwise.
func count(n int, known bool) string {
	if !known {
		return ""
	}

	return strconv.Itoa(n)
}

// known is a code of the plan, "" for ZZZZ.
func known(code string) string {
	if code == zzzz {
		return ""
	}

	return code
}

// flightCallsign is a callsign a flight plan takes, "" for one too long.
func flightCallsign(cs string) string {
	if len(cs) > maxCallsign {
		return ""
	}

	return cs
}

// clock is the off-block time in the layout given, e.g. its hour by
// "15", "" without one.
func clock(p *Plan, layout string) string {
	// Draft always gives one, but a plan may be made by hand.
	if p.OffBlock.IsZero() {
		return ""
	}

	return p.OffBlock.UTC().Format(layout)
}
