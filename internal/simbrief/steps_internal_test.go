package simbrief

import (
	"bytes"
	"errors"
	"fmt"
	"math"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// A plan's changes of altitude are in SkyDemon's file, each at the leg from
// the point the plan has it at, begun there, and so on to the next one, as
// the file reads back; the route itself and the first legs are at the first
// altitude. The SID's and the STAR's fixes are left out all the same.
func TestStepsToFile(t *testing.T) {
	t.Parallel()

	p, err := DecodePlan(readFixture(t, "ofp-steps.json"))
	if err != nil {
		t.Fatal(err)
	}

	const told = "FL60, FL70 from FGHIJ, FL80 from PQRST"
	if got := p.Altitudes(); got != told || p.StepsText() != "Altitudes: "+told+"." {
		t.Errorf("%q, %q, %v", got, p.StepsText(), p.StepsErr)
	}

	data := FlightPlan(p, nil)
	want := `StartType="Aerodrome" Level="FL60" Rules="Mixed">
    <RhumbLineRoute To="N504800.00 E0115400.00" ToType="Unknown" Level="MSL" LevelChange="B" />
    <RhumbLineRoute To="N501800.00 E0115400.00" ToType="Unknown" Level="MSL" LevelChange="B" />
    <RhumbLineRoute To="N495400.00 E0115400.00" ToType="Unknown" Level="FL70" LevelChange="F" />
    <RhumbLineRoute To="N493000.00 E0115400.00" ToType="Unknown" Level="FL70" LevelChange="B" />
    <RhumbLineRoute To="N490600.00 E0115400.00" ToType="Unknown" Level="FL80" LevelChange="F" />
    <RhumbLineRoute To="N483000.00 E0114800.00" ToType="Aerodrome" Level="FL80" LevelChange="B" />
`

	if !strings.Contains(string(data), want) {
		t.Errorf("file\n%s", data)
	}

	routes, skipped, err := flightplan.ParseRoutes(bytes.NewReader(data), nil)
	if err != nil || len(skipped) > 0 || len(routes) != 1 {
		t.Fatalf("%d routes, %v, %v", len(routes), skipped, err)
	}

	r := &routes[0]
	if ft, isFL := r.PlannedLevel(); ft != 6000 || !isFL {
		t.Errorf("planned at %d ft, flight level %v", ft, isFL)
	}

	if got := legsOf(r.Points); got != "FL60-FL60-FL70<-FL70-FL80<-FL80" {
		t.Errorf("legs %s", got)
	}
}

// legsOf are the levels of the legs to points, each with a < after it that
// is only changed to from the leg's start.
func legsOf(points []flightplan.Point) string {
	out := make([]string, 0, len(points))

	for _, pt := range points[1:] {
		leg := flightplan.LevelAttr(pt.LevelFt, pt.FlightLevel)
		if pt.LevelAtEnd {
			leg += "<"
		}

		out = append(out, leg)
	}

	return strings.Join(out, "-")
}

// A step back to the first altitude is the route's own again in SkyDemon,
// begun at its point as any.
func TestStepBackToFile(t *testing.T) {
	t.Parallel()

	p := testPlan(t)
	p.Steps = []Step{{At: 1, LevelFt: 4500}, {At: 2, LevelFt: 3500}}

	got := string(FlightPlan(p, nil))
	for _, want := range []string{
		`"RadioAid" Level="4500" LevelChange="F"`, `"Aerodrome" Level="MSL" LevelChange="F"`,
	} {
		if !strings.Contains(got, want) {
			t.Errorf("no %s in\n%s", want, got)
		}
	}
}

// stepsFix is a fix in cruise of the ident, one in latitude after the other,
// at an altitude in feet, 0 for none, reached by via, flagged as a SID's or
// a STAR's with a * before the ident.
func stepsFix(n int, ident, via string, feet int) string {
	id, mark := strings.TrimPrefix(ident, "*"), "0"
	if id != ident {
		mark = "1"
	}

	stage := "CRZ"
	if feet == 0 {
		stage = "CLB"
	}

	return fmt.Sprintf(`{"ident":%q,"type":"wpt","pos_lat":"%g","pos_long":"7.0","stage":%q,`+
		`"via_airway":%q,"is_sid_star":%q,"altitude_feet":"%d"}`,
		id, 51.0+float64(n)/100, stage, via, mark, feet)
}

// stepsOFP is an OFP of fixes, each an ident, its airway and its altitude,
// see stepsFix, at an initial altitude, of the route and the step climbs.
func stepsOFP(initial, transAlt, route, climbs string, fixes ...string) []byte {
	all := make([]string, 0, len(fixes))

	for i, f := range fixes {
		var (
			ident, via string
			feet       int
		)

		_, _ = fmt.Sscan(f, &ident, &via, &feet)

		// A fix again is where it was.
		place := i
		for j, g := range fixes[:i] {
			if strings.Fields(g)[0] == ident {
				place = j

				break
			}
		}

		all = append(all, stepsFix(place, ident, via, feet))
	}

	body := ofpWith("["+strings.Join(all, ",")+"]", testDestination,
		fmt.Sprintf(`{"initial_altitude":%q,"stepclimb_string":%q}`, initial, climbs),
		fmt.Sprintf(`{"flight_rules":"I","route":%q}`, route))

	return bytes.Replace(body, []byte(`"pos_long":7.1427}`),
		[]byte(`"pos_long":7.1427,"trans_alt":`+transAlt+`}`), 1)
}

// stepsCase is an OFP, see stepsOFP, with the altitudes taken of it and why
// others aren't.
type stepsCase struct {
	name, initial, transAlt, route, climbs string
	fixes                                  []string
	want                                   string
	err                                    error
}

// The altitudes most stepsCases have at their fixes: none known, FL60 all
// along, and with the changes of stepsRoute and stepsClimbs.
func stepsPlain() []string {
	return []string{"AAAAA T1 0", "BBBBB T1 0", "CCCCC T2 0", "DDDDD T2 0"}
}

func stepsFlat() []string {
	return []string{"AAAAA T1 6000", "BBBBB T1 6000", "CCCCC T2 6000", "DDDDD T2 6000"}
}

func stepsStepped() []string {
	return []string{"AAAAA T1 6000", "BBBBB T1 7000", "CCCCC T2 7000", "DDDDD T2 8000"}
}

// The same changes as either source has them, and a route without.
const (
	stepsRoute   = "N0135F060 AAAAA T1 BBBBB/N0135F070 T2 CCCCC/N0140F080 T2 DDDDD"
	stepsClimbs  = "EDKB/0060/BBBBB/0070/CCCCC/0080"
	stepsWithout = "N0135F060 AAAAA T1 BBBBB T2 DDDDD"
)

// The changes are taken of the route and of the step climbs, at the point
// each names.
func TestSteps(t *testing.T) {
	t.Parallel()

	const both = "FL60, FL70 from BBBBB, FL80 from CCCCC"

	plain, flat, stepped := stepsPlain(), stepsFlat(), stepsStepped()

	testSteps(t, []stepsCase{
		{"both agree", "6000", "5000", stepsRoute, stepsClimbs, plain, both, nil},
		{"both agree against the navlog", "6000", "5000", stepsRoute, stepsClimbs, flat, both, nil},
		{"none", "6000", "5000", stepsWithout, "EDKB/0060", plain, "FL60", nil},
		{"no source", "6000", "5000", "", "", plain, "FL60", nil},
		{"the route alone", "6000", "5000", stepsRoute, "", stepped, both, nil},
		{"the step climbs alone", "6000", "5000", stepsWithout, stepsClimbs, stepped, both, nil},
		{"the step climbs without a route", "6000", "5000", "", stepsClimbs, plain, both, nil},
		{"not said there", "6000", "5000", stepsRoute, "NONE", plain, both, nil},
		{"none said there", "6000", "5000", stepsRoute, "EDKB/0060", plain, both, nil},
		{"a slash too many", "6000", "5000", stepsWithout, "EDKB/0060/", plain, "FL60", nil},
		{
			"spaces between them", "6000", "5000", stepsWithout, "EDKB/0060 BBBBB/0070", plain,
			"FL60, FL70 from BBBBB", nil,
		},
		{
			"with the airports and runways, small", "6000", "5000",
			"edkb/29 n0135f060 AAAAA3N AAAAA T1 BBBBB/n0135f070 T2 DDDDD DDDDD2B EDLN/26R", "",
			plain, "FL60, FL70 from BBBBB", nil,
		},

		// Which altitude.
		{
			"down and back", "8000", "5000",
			"N0135F080 AAAAA/N0135F060 T1 BBBBB T2 CCCCC/N0135F080 T2 DDDDD", "", plain,
			"FL80, FL60 from AAAAA, FL80 from CCCCC", nil,
		},
		{
			"the speed alone", "6000", "5000",
			"N0135F060 AAAAA/N0140F060 T1 BBBBB/M021F070 T2 CCCCC/N0140F070 DCT ZZZZZ/N0150F070",
			"EDKB/0060/BBBBB/0070", plain, "FL60, FL70 from BBBBB", nil,
		},
		{
			"without a speed", "6000", "5000", "N0135F060 AAAAA/F070 T1 BBBBB", "", plain,
			"FL60, FL70 from AAAAA", nil,
		},
		{
			"an altitude, then a flight level", "4500", "5000",
			"N0120A045 AAAAA T1 BBBBB/N0120F070", "EDKB/0045/BBBBB/0070", plain,
			"4,500 ft, FL70 from BBBBB", nil,
		},
		{
			"a flight level, then an altitude", "7000", "5000",
			"N0120F070 AAAAA T1 BBBBB/N0120A045", "", plain, "FL70, 4,500 ft from BBBBB", nil,
		},
		{
			"the step climbs up to the transition altitude", "3000", "5000", "N0120A030 AAAAA",
			"EDKB/0030/AAAAA/0050/BBBBB/0070", plain,
			"3,000 ft, 5,000 ft from AAAAA, FL70 from BBBBB", nil,
		},
		{
			"no transition altitude", "6000", "0", "N0120F060 AAAAA",
			"EDKB/0060/AAAAA/0080", plain, "FL60, FL80 from AAAAA", nil,
		},
		{
			"F up to the transition altitude", "9000", "11000",
			"N0150F090 AAAAA T1 BBBBB/N0150F100 T2 DDDDD/N0150F120",
			"EDKB/0090/BBBBB/0100/DDDDD/0120", plain,
			"9,000 ft, 10,000 ft from BBBBB, FL120 from DDDDD", nil,
		},
		{
			"altitudes above the transition altitude", "8000", "5000",
			"N0120A080 DCT AAAAA DCT BBBBB", "EDKB/0080/BBBBB/0095/CCCCC/0060", plain,
			"8,000 ft, 9,500 ft from BBBBB, 6,000 ft from CCCCC", nil,
		},
		{
			"metres, as the navlog has them", "35100", "5000",
			"N0450S1070 AAAAA/K0830S1130 T1 BBBBB/K0830S1190 T2 DDDDD",
			"EDKB/0351/AAAAA/1130/BBBBB/1190",
			[]string{"AAAAA T1 35100", "BBBBB T1 37100", "CCCCC T2 39100", "DDDDD T2 39100"},
			"FL351, FL371 from AAAAA, FL391 from BBBBB", nil,
		},
		{
			"metres alone", "35100", "5000", "N0450S1070 AAAAA/K0830S1130", "", plain,
			"FL351, FL371 from AAAAA", nil,
		},
		{
			"no plain change", "6000", "5000",
			"N0135F060 AAAAA/N0135VFR T1 BBBBB VFR C/CCCCC/M021F070F090 T2 DDDDD/N0135F080", "",
			plain, "FL60, FL80 from DDDDD", nil,
		},

		// At which point.
		{
			"a position", "5500", "5000",
			"N0137F055 DCT 510000N0070000E DCT 510035N0070001E/N0137F065 DCT", "",
			[]string{"5100N00700E DCT 5500", "5101N00700E DCT 6500", "AAAAA DCT 6500"},
			"FL55, FL65 from 5101N00700E", nil,
		},
		{
			"a position to the minute", "5500", "5000", "N0137F055 5102N00700E/N0137F065", "",
			[]string{"USER1 DCT 0", "USER2 DCT 0", "USER3 DCT 0", "USER4 DCT 0", "USER5 DCT 0"},
			"FL55", errStepPlace,
		},
		{
			"a fix listed twice in a row", "6000", "5000",
			"N0135F060 AAAAA T1 BBBBB/N0135F070 T2 CCCCC", "EDKB/0060/BBBBB/0070",
			[]string{"AAAAA T1 0", "BBBBB T1 0", "BBBBB T2 0", "CCCCC T2 0"},
			"FL60, FL70 from BBBBB", nil,
		},
		{
			"passed twice, the route tells which", "6000", "5000",
			"N0135F060 AAAAA DCT BBBBB DCT AAAAA/N0135F070 DCT CCCCC", "EDKB/0060/AAAAA/0070",
			[]string{"AAAAA DCT 0", "BBBBB DCT 0", "AAAAA DCT 0", "CCCCC DCT 0"},
			"FL60, FL70 from AAAAA", nil,
		},
		{
			"passed twice, nothing tells which", "6000", "5000",
			"N0135F060 AAAAA/N0135F070 T1 CCCCC", "EDKB/0060/AAAAA/0070",
			[]string{"AAAAA T1 0", "BBBBB T1 0", "AAAAA T1 0", "CCCCC T1 0"},
			"FL60", errStepPlace,
		},
		{
			"a point it doesn't have", "6000", "5000",
			"N0135F060 AAAAA T1 ZZZZZ/N0135F070 T2 DDDDD", "EDKB/0060/ZZZZZ/0070", plain,
			"FL60", errStepPlace,
		},
		{
			"a point only the route has", "6000", "5000", stepsRoute,
			"EDKB/0060/ZZZZZ/0070/CCCCC/0080", stepped, both, nil,
		},
		{
			"in another order", "6000", "5000",
			"N0135F060 CCCCC/N0135F070 T1 BBBBB/N0135F080 T2 DDDDD", "", plain, "FL60",
			errStepPlace,
		},

		// On the SID and the STAR.
		{
			"at the SID's last fix", "6000", "5000",
			"N0135F060 SID1A SSSSS/N0135F070 T1 AAAAA T1 BBBBB", "EDKB/0060/SSSSS/0070",
			[]string{"*XX1 SID1A 0", "SSSSS SID1A 0", "AAAAA T1 0", "BBBBB T1 0"},
			"FL60, FL70 from SSSSS", nil,
		},
		{
			"on the SID", "4000", "5000", "N0135A040 SID1A SSSSS T1 AAAAA T1 BBBBB",
			"EDKB/0040/XX1/0050/XX2/0070",
			[]string{"*XX1 SID1A 0", "*XX2 SID1A 0", "SSSSS SID1A 0", "AAAAA T1 0", "BBBBB T1 0"},
			"4,000 ft, FL70 from SSSSS", nil,
		},
		{
			"on the SID, its last fix on the climb still", "4000", "5000",
			"N0135F040 SID1A SSSSS T1 AAAAA T1 BBBBB", "EDKB/0040/XX1/0050/XX2/0070",
			[]string{
				"*XX1 SID1A 4000", "*XX2 SID1A 5000", "SSSSS SID1A 5600", "AAAAA T1 7000",
				"BBBBB T1 7000",
			},
			"4,000 ft, FL70 from SSSSS", nil,
		},
		{
			"where the STAR starts, and on it", "6000", "5000",
			"N0135F060 AAAAA T1 BBBBB/N0135F070 STAR1B",
			"EDKB/0060/BBBBB/0070/YY1/0060/YY2/0050",
			[]string{"AAAAA T1 0", "BBBBB T1 0", "*YY1 STAR1B 0", "*YY2 STAR1B 0"},
			"FL60, FL70 from BBBBB", nil,
		},
		{
			"on the STAR alone", "6000", "5000", "N0135F060 AAAAA T1 BBBBB STAR1B",
			"EDKB/0060/YY1/0050",
			[]string{"AAAAA T1 0", "BBBBB T1 0", "*YY1 STAR1B 0", "*YY2 STAR1B 0"},
			"FL60", nil,
		},
	})
}

// Changes that contradict each other or the navlog, or can't be read, leave
// the plan at its first altitude, and it says why.
func TestStepsLeftOut(t *testing.T) {
	t.Parallel()

	plain, flat, stepped := stepsPlain(), stepsFlat(), stepsStepped()

	testSteps(t, []stepsCase{
		{
			"another point", "6000", "5000", stepsRoute, "EDKB/0060/AAAAA/0070/CCCCC/0080", stepped,
			"FL60", errStepSource,
		},
		{
			"another altitude", "6000", "5000", stepsRoute, "EDKB/0060/BBBBB/0070/CCCCC/0090",
			stepped, "FL60", errStepSource,
		},
		{
			"one more", "6000", "5000", stepsRoute, stepsClimbs + "/DDDDD/0090", stepped, "FL60",
			errStepSource,
		},
		{"the navlog against one", "6000", "5000", stepsRoute, "", flat, "FL60", errStepNavlog},
		{
			"the navlog against the first part", "6000", "5000",
			"N0135F060 AAAAA T1 CCCCC/N0135F070", "",
			[]string{"AAAAA T1 7000", "BBBBB T1 7000", "CCCCC T2 7000", "DDDDD T2 7000"},
			"FL60", errStepNavlog,
		},
		{
			"the navlog against one point of a part", "6000", "5000",
			"N0135F060 AAAAA T1 DDDDD/N0135F070", "",
			[]string{
				"AAAAA T1 6000", "BBBBB T1 7000", "CCCCC T2 7000", "DDDDD T2 7000",
				"EEEEE T2 7000",
			},
			"FL60", errStepNavlog,
		},
		{
			"an altitude the navlog doesn't have", "6000", "5000",
			"N0135F060 AAAAA T1 BBBBB/N0135F100", "",
			[]string{"AAAAA T1 6000", "BBBBB T1 7000", "CCCCC T2 7000", "DDDDD T2 7000"},
			"FL60", errStepNavlog,
		},
		{
			"on the way to it to the end", "6000", "5000",
			"N0135F060 AAAAA T1 BBBBB/N0135F100", "",
			[]string{"AAAAA T1 6000", "BBBBB T1 7000", "CCCCC T2 7000"},
			"FL60",
			errStepNavlog,
		},
		{
			"a change too few", "6000", "5000", stepsWithout, "EDKB/0060/BBBBB/0070",
			[]string{"AAAAA T1 6000", "BBBBB T1 7000", "CCCCC T2 8000", "DDDDD T2 8000"},
			"FL60", errStepNavlog,
		},
		{
			"one missing between two in a row", "6000", "5000", stepsWithout,
			"EDKB/0060/CCCCC/0080",
			[]string{"AAAAA T1 6000", "BBBBB T1 6000", "CCCCC T2 7000", "DDDDD T2 8000"},
			"FL60", errStepNavlog,
		},
		{
			"changes in a row, the one before not reached", "6000", "5000",
			"N0135F060 AAAAA T1 BBBBB/N0135F100 T2 CCCCC/N0135F060", "",
			[]string{"AAAAA T1 6000", "BBBBB T1 6000", "CCCCC T2 8000", "DDDDD T2 6000"},
			"FL60, FL100 from BBBBB, FL60 from CCCCC", nil,
		},
		{
			"reached by the next change", "6000", "5000",
			"N0135F060 AAAAA/N0135F080 T1 CCCCC/N0135F060 T2 DDDDD", "",
			[]string{"AAAAA T1 6000", "BBBBB T1 7000", "CCCCC T2 8000", "DDDDD T2 6000"},
			"FL60, FL80 from AAAAA, FL60 from CCCCC", nil,
		},
		{
			"metres read as feet, no fix after", "35100", "5000", "", "ZBAA/1070/BBBBB/0600",
			[]string{"AAAAA T1 35100", "BBBBB T1 35100", "*YY1 STAR1B 19700"},
			"FL351", errStepNavlog,
		},
		{
			"metres read as feet", "35100", "5000", "", "ZBAA/1070/BBBBB/0600",
			[]string{"AAAAA T1 35100", "BBBBB T1 35100", "CCCCC T2 19700", "DDDDD T2 19700"},
			"FL351", errStepNavlog,
		},
		{
			"metres, then feet", "35100", "5000", "", "ZBAA/1070/BBBBB/0370",
			[]string{"AAAAA T1 35100", "BBBBB T1 35100", "CCCCC T2 37000", "DDDDD T2 37000"},
			"FL351, FL370 from BBBBB", nil,
		},
		{
			"none known, but the navlog changes", "6000", "5000", stepsWithout, "EDKB/0060",
			[]string{"AAAAA T1 6000", "BBBBB T1 7000", "CCCCC T2 8000", "DDDDD T2 8000"},
			"FL60", errStepNavlog,
		},
		{
			"on the climb still, up and down", "6000", "5000",
			"N0135F060 AAAAA T1 BBBBB/N0135F080 T2 DDDDD/N0135F060", "",
			[]string{
				"AAAAA T1 4100", "BBBBB T1 6000", "CCCCC T2 7100", "XXXXX T2 8040",
				"DDDDD T2 8000", "EEEEE T2 7000", "FFFFF T2 6000",
			},
			"FL60, FL80 from BBBBB, FL60 from DDDDD", nil,
		},
		{
			"none, with the STAR lower", "6000", "5000", stepsWithout, "EDKB/0060",
			[]string{"AAAAA T1 6000", "BBBBB T1 6000", "*YY1 STAR1B 5000", "*YY2 STAR1B 4000"},
			"FL60", nil,
		},
		{
			"another first altitude", "5000", "4000", stepsRoute, stepsClimbs, plain, "FL50",
			errStepFirst,
		},
		{
			"no first altitude", "6000", "5000", "DCT AAAAA/N0135F070", "", plain, "FL60",
			errStepFirst,
		},
		{
			"a level that isn't one", "6000", "5000", "N0135F060 AAAAA/N0135F07 T1 BBBBB", "",
			plain, "FL60", errStepRead,
		},
		{
			"a speed that isn't one", "6000", "5000",
			"N0135F060 AAAAA T1 BBBBB/N135F070 T2 CCCCC/N0135F080 T2 DDDDD", "", plain, "FL60",
			errStepRead,
		},
		{
			"a level misspelt", "6000", "5000",
			"N0135F060 AAAAA T1 BBBBB/FL070 T2 CCCCC/F080 T2 DDDDD", "", plain, "FL60",
			errStepRead,
		},
		{
			"no altitude", "6000", "5000", "N0135F060 AAAAA/N0135F000", "", plain, "FL60",
			errStepRead,
		},
		{
			"step climbs that can't be read", "6000", "5000", stepsWithout,
			"EDKB/0060/BBBBB/FL70", plain, "FL60", errStepRead,
		},
		{
			"a point without a level", "6000", "5000", stepsWithout, "EDKB/0060/BBBBB", plain,
			"FL60", errStepRead,
		},
		{
			"higher than any", "6000", "5000", stepsWithout, "EDKB/0060/BBBBB/9999", plain, "FL60",
			errStepRead,
		},
		{
			"far too many words", "6000", "5000",
			"N0135F060 AAAAA/N0135F070" + strings.Repeat(" DCT", maxWords), "", plain, "FL60",
			errStepRead,
		},
	})
}

// testSteps reads each of the cases.
func testSteps(t *testing.T, cases []stepsCase) {
	t.Helper()

	for i := range cases {
		tc := &cases[i]

		p, err := DecodePlan(stepsOFP(tc.initial, tc.transAlt, tc.route, tc.climbs, tc.fixes...))
		if err != nil {
			t.Fatalf("%s: %v", tc.name, err)
		}

		if got := p.Altitudes(); got != tc.want || !errors.Is(p.StepsErr, tc.err) {
			t.Errorf("%s: %s, %v; want %s, %v", tc.name, got, p.StepsErr, tc.want, tc.err)
		}

		if left := strings.Contains(p.StepsText(), "are left out, as "); left != (tc.err != nil) ||
			left != strings.Contains(p.Read, ", left out: ") {
			t.Errorf("%s: %q, read %q", tc.name, p.StepsText(), p.Read)
		}
	}
}

// Many changes are told of only so far, and one at a point without an ident
// by its number.
func TestAltitudesText(t *testing.T) {
	t.Parallel()

	p := &Plan{LevelFt: 6000, FlightLevel: true, Points: make([]Point, 12)}
	for i := range 10 {
		p.Steps = append(p.Steps, Step{At: i + 1, LevelFt: 7000 + i*100, FlightLevel: true})
	}

	got := p.Altitudes()
	if !strings.HasPrefix(got, "FL60, FL70 from point 2, ") ||
		!strings.HasSuffix(got, ", FL77 from point 9 and 2 more") {
		t.Errorf("%s", got)
	}

	p.Steps, p.StepsErr = nil, errStepNavlog

	const want = "SimBrief's changes of altitude are left out, as its navlog is at other " +
		"altitudes: set them in SkyDemon."
	if got := p.StepsText(); got != want {
		t.Errorf("%s", got)
	}
}

// The line for the log has both sources as read, and why neither counts.
func TestStepsRead(t *testing.T) {
	t.Parallel()

	p, err := DecodePlan(stepsOFP("6000", "5000", "N0135F060 AAAAA/N0135F070 T1 BBBBB",
		"EDKB/0060/BBBBB/0070", "AAAAA T1 0", "BBBBB T1 0"))
	if err != nil {
		t.Fatal(err)
	}

	const want = "; atc changes AAAAA/N0135F070, stepclimb_string EDKB/0060/BBBBB/0070, left " +
		"out: its route and its step climbs have different ones; "
	if !strings.Contains(p.Read, want) {
		t.Errorf("read %q", p.Read)
	}
}

// A position of a route is where it says, south and west too; anything else
// is none.
func TestPlaceOf(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name     string
		lat, lon float64
	}{
		{"54N020W", 54, -20},
		{"5430S02015E", -54.5, 20.25},
		{"503336N0071048W", 50.56, -7.18},
	} {
		got := placeOf(tc.name)
		if math.Abs(got.lat-tc.lat) > 1e-9 || math.Abs(got.lon-tc.lon) > 1e-9 || got.within <= 0 {
			t.Errorf("%s: %+v", tc.name, got)
		}
	}

	for _, name := range []string{"", "NVO", "T202", "54N20W", "5030N", "50N0070E1"} {
		if got := placeOf(name); got != (place{}) {
			t.Errorf("%s: %+v", name, got)
		}
	}
}

// The burn in cruise is that at the first altitude, as the plan's other
// figures of it, whatever is burned higher up.
func TestStepsBurn(t *testing.T) {
	t.Parallel()

	fixes := make([]apiFix, 0, 2)
	for _, ft := range []float64{6000, 7000} {
		fixes = append(fixes, apiFix{
			Stage: "CRZ", AltitudeFeet: number{v: ft, ok: true},
			FuelFlow: number{v: ft / 100, ok: true},
		})
	}

	if got := cruiseBurn(fixes, 6000, 1); got != 60 {
		t.Errorf("%g kg/h", got)
	}
}
