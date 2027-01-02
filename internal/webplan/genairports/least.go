package main

import "strings"

// What the places are counted as, for the least of each, see package enough.
const (
	ofFields      = "airfields"
	ofReports     = "airports likely to have METARs"
	ofElevations  = "airfields with an elevation"
	ofRunways     = "airfields with runways"
	ofCountries   = "airfields with a country"
	ofAids        = "radio aids"
	ofVORs        = "VORs of openAIP's"
	ofPoints      = "reporting points"
	ofTheirFields = "reporting points with an airfield"
	ofRadios      = "airfields with frequencies"
	ofSectors     = "sectors of the FIS"
	ofFixes       = "IFR waypoints"
	ofFuels       = "airfields with fuel"
	ofDeclared    = "airfields with less runway declared"
	ofHours       = "airfields with opening hours"
)

// least is how many there have to be of each: about half of those there were on
// 2 January 2027.
func least() map[string]int {
	//nolint:mnd // see above
	return map[string]int{
		ofFields: 19000, ofReports: 2400, ofElevations: 18000, ofRunways: 14000,
		ofCountries: 19000, ofAids: 5500,
		ofVORs: 1400, ofPoints: 3000, ofTheirFields: 2500, ofRadios: 5500, ofSectors: 70,
		ofFixes: 650, ofFuels: 2500, ofDeclared: 700, ofHours: 200,
	}
}

// countsOf is how many of each there are, without those of openAIP's and of DFS's
// where their folders aren't there. So many airfields have frequencies.
func countsOf(fields, aids, fixes []place, theirs *openaip, radios int) map[string]int {
	have := func(all []place, has func(p *place) bool) int {
		n := 0

		for i := range all {
			if has(&all[i]) {
				n++
			}
		}

		return n
	}

	out := map[string]int{
		ofFields:     len(fields),
		ofReports:    ofKind(fields, "M"),
		ofElevations: have(fields, func(p *place) bool { return p.elevation != "" }),
		ofRunways:    have(fields, func(p *place) bool { return p.runways != "" }),
		ofCountries:  have(fields, func(p *place) bool { return p.country != "" }),
		ofAids:       len(aids),
	}

	// A folder without any has been an error already, see pointsOf and fixesOf.
	if len(theirs.Points) > 0 {
		out[ofPoints] = len(theirs.Points)
		// Where others have their runways.
		out[ofTheirFields] = have(theirs.Points, func(p *place) bool { return p.runways != "" })
		out[ofVORs] = len(theirs.Aids.VORs)
		out[ofRadios], out[ofSectors] = radios, len(theirs.Sectors)
		out[ofFuels] = have(fields, func(p *place) bool { return p.knows(factFuel) })
		out[ofDeclared] = have(fields, func(p *place) bool {
			return p.knows(factTakeoff) || p.knows(factLanding)
		})
	}

	if len(fixes) > 0 {
		out[ofFixes] = len(fixes)
		out[ofHours] = have(fields, func(p *place) bool { return p.hours != "" })
	}

	return out
}

// knows is whether one of p's facts begins with the letter.
func (p *place) knows(letter string) bool {
	return strings.Contains(" "+p.facts, " "+letter)
}
