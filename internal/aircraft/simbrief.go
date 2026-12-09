package aircraft

import (
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// Equipment is what SimBrief's airframe of the aircraft says for an ICAO
// flight plan, as SkyDemon's profile has it: Equipment1, e.g.
// "BDFGLORVY", Equipment2, e.g. "S", PbnEquipment, e.g. "B2C2D2O2S1",
// and the HexCode; "" for any SimBrief doesn't say.
type Equipment struct {
	COMNAV, Surveillance, PBN, HexCode string
}

// FromSimBrief is the equipment of SimBrief's airframe a, of the pilot's
// latest plan, for the sim's aircraft s, and "", or nil and why not,
// e.g. that the plan is for another aircraft: a's type must be s's, by
// the ATC MODEL, and its registration s's, whatever their dashes and
// case, e.g. D-EXXX and DEXXX. A pilot may have airframes of the same
// registration for several types, e.g. one for each aircraft MSFS has
// of it: only the type tells them apart.
func FromSimBrief(s *Sim, a *simbrief.Airframe) (*Equipment, string) {
	simType := icaoType(s.ATCModel)

	switch {
	case simType == "":
		return nil, "the sim gives no ICAO type to match SimBrief's airframe by"
	case a.ICAO == "" || a.Registration == "":
		return nil, "SimBrief's latest plan names no aircraft type or registration"
	case a.ICAO != simType || ident.PlainRegistration(a.Registration) != ident.PlainRegistration(s.ATCID):
		return nil, "SimBrief's latest plan is for " + a.ICAO + " " + a.Registration +
			", not the sim's " + simType + " " + s.ATCID
	}

	equipment := &Equipment{
		COMNAV:       comnav(a.COMNAV),
		Surveillance: a.Surveillance,
		PBN:          a.PBN,
		HexCode:      a.HexCode,
	}

	if *equipment == (Equipment{}) {
		return nil, "SimBrief's airframe of it gives no equipment"
	}

	return equipment, ""
}

// comnav is ICAO's item 10a as SkyDemon's Equipment1 has it: its codes
// in order, each once, S, the standard VHF radio, VOR and ILS, as L, O
// and V, e.g. "BDFGLORVY" of SimBrief's "SBDFGRY". A code is a letter
// and the digit after it, if any, e.g. J1 or E2.
func comnav(item string) string {
	var codes []string

	add := func(c string) {
		if !slices.Contains(codes, c) {
			codes = append(codes, c)
		}
	}

	for i := 0; i < len(item); i++ {
		c := item[i : i+1]
		if c < "A" || c > "Z" {
			continue
		}

		if i+1 < len(item) && item[i+1] >= '0' && item[i+1] <= '9' {
			c = item[i : i+2]
			i++
		}

		if c == "S" {
			add("L")
			add("O")
			add("V")

			continue
		}

		add(c)
	}

	slices.Sort(codes)

	return strings.Join(codes, "")
}
