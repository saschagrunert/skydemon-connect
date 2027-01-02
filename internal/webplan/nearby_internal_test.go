package webplan

import (
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// aroundEDFE are airfields north of EDFE, each 0.1° further, which is 6 NM, in
// the order of the file, after EDFE and EDKB. The DA40 needs some 700 m to land.
const aroundEDFE = "airports\t2026-06-20\n" +
	"A\tEDFE\tFrankfurt-Egelsbach\t49.972\t8.630\t384\t08 1400 asphalt\n" +
	"A\tBESIDE\tGliders\t49.990\t8.630\t384\t08 1400 asphalt\n" +
	"H\tROOF\tHospital\t50.072\t8.630\t384\n" +
	"A\tSHORT\tShort\t50.072\t8.640\t384\t08 400 asphalt\n" +
	"A\tNONE\tNo runway\t50.072\t8.650\t384\n" +
	"A\tARMY\tSomewhere Army\t50.072\t8.660\t384\t08 2000 asphalt\n" +
	"A\tTIGHT\tTight\t50.172\t8.630\t384\t08 850 asphalt\n" +
	"A\tFIRST\tFirst\t50.272\t8.630\t384\t08 1500 asphalt\n" +
	"M\tSECOND\tBoth Airport / Air Base\t50.372\t8.630\t384\t08 2500 asphalt\n" +
	"A\tTHIRD\tThird\t50.472\t8.630\t384\t08 1500 asphalt\n" +
	"A\tFOURTH\tFourth\t50.572\t8.630\t384\t08 1500 asphalt\n" +
	"A\tEDKB\tBonn-Hangelar\t50.769\t7.164\t197\t11 800 asphalt\n" +
	"A\tFAR\tFar\t50.872\t8.630\t384\t08 1500 asphalt\n"

// nearbyPlan is the plan of EDKB-EDFE among places, its file changed by with.
func nearbyPlan(t *testing.T, places string, with ...string) *Plan {
	t.Helper()

	p := New("test")

	_, err := p.airports(None{}, []byte(places))
	if err != nil {
		t.Fatal(err)
	}

	testOpen(t, p, exampleFile, exampleText(t, exampleFile, with...))

	return planOf(t, p, 0, Picks{})
}

// codesOf are the codes of nearby airfields.
func codesOf(nearby []Nearby) string {
	out := make([]string, 0, len(nearby))
	for i := range nearby {
		out = append(out, nearby[i].Airfield.ID)
	}

	return strings.Join(out, " ")
}

// withoutFields is aroundEDFE without the lines that have any of these in them.
func withoutFields(parts ...string) string {
	return strings.Join(
		slices.DeleteFunc(strings.SplitAfter(aroundEDFE, "\n"), func(line string) bool {
			return slices.ContainsFunc(parts, func(part string) bool {
				return strings.Contains(line, "\t"+part+"\t")
			})
		}),
		"",
	)
}

// The three nearest airfields that the aircraft can land on are told, a tight one
// only where there are too few others.
func TestNearby(t *testing.T) {
	t.Parallel()

	const (
		last = "</PrimaryRoute>"
		ifr  = `Rules="Ifr"`
		vfr  = `Rules="Vfr"`
	)

	for name, tc := range map[string]struct {
		places string
		with   []string
		want   string
	}{
		"the nearest":      {aroundEDFE, nil, "FIRST SECOND THIRD"},
		"with a tight one": {withoutFields("THIRD", "FOURTH"), nil, "TIGHT FIRST SECOND"},
		"none":             {withoutFields("TIGHT", "FIRST", "SECOND", "THIRD", "FOURTH"), nil, ""},
		"by IFR":           {aroundEDFE, []string{vfr, ifr}, "SECOND"},
		"with an alternate": {
			aroundEDFE,
			[]string{last, `<Alternate To="N500000.00 E0075600.00" ToType="Aerodrome" />` + last},
			"",
		},
		"with one that can't be read": {
			aroundEDFE, []string{last, `<Alternate To="nowhere" />` + last}, "",
		},
		"with the fuel for two": {
			aroundEDFE, []string{`TaxiFuel="8.000000"`, `TaxiFuel="49.500000"`}, "TIGHT FIRST",
		},
		"without the fuel to get there": {
			aroundEDFE, []string{`TaxiFuel="8.000000"`, `TaxiFuel="60.000000"`}, "",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			plan := nearbyPlan(t, tc.places, tc.with...)
			if got := codesOf(plan.Nearby); got != tc.want {
				t.Errorf("got %q, want %q", got, tc.want)
			}

			for _, one := range plan.Nearby {
				if one.Tight != (one.Airfield.ID == "TIGHT") || one.LeftM == nil || one.Wind {
					t.Errorf("%+v", one)
				}
			}
		})
	}
}

// What is no airfield for the flight isn't told, and of several runways the one
// that leaves the most counts.
func TestNearbyFields(t *testing.T) {
	t.Parallel()

	const (
		figures = "DA40"
		without = "ZZZZ"
	)

	for name, tc := range map[string]struct {
		craft, field string
		// lengthM is 0 for one that isn't told.
		lengthM int
	}{
		"any":                     {figures, "A\tONE\tAny\t%s\t384\t08 1500 asphalt", 1500},
		"the military's":          {figures, "A\tONE\tRAAF Base Any\t%s\t384\t08 1500 asphalt", 0},
		"shared with it":          {figures, "A\tONE\tAny AFB/Other\t%s\t384\t08 1500 asphalt", 1500},
		"its own field":           {figures, "A\tONE\tRNAS Any/Some Field\t%s\t384\t08 1500 asphalt", 0},
		"uphill and down":         {figures, "A\tONE\tAny\t%s\t384\t08 1500 asphalt 0 30", 1500},
		"a name like it":          {figures, "A\tONE\tGraf Nasser\t%s\t384\t08 1500 asphalt", 1500},
		"no elevation":            {figures, "A\tONE\tAny\t%s\t\t08 1500 asphalt", 0},
		"too high":                {figures, "A\tONE\tAny\t%s\t3600\t08 1500 asphalt", 0},
		"the longer one is grass": {figures, "A\tONE\tAny\t%s\t384\t08 830 grass,09 810 asphalt", 810},
		"a threshold":             {without, "A\tONE\tAny\t%s\t384\t08 1500 asphalt 0 0 900 900", 0},
		"ice":                     {without, "A\tONE\tAny\t%s\t384\t08 1500 ice", 0},
		"grass, from asphalt":     {without, "A\tONE\tAny\t%s\t384\t08 1500 grass", 0},
		"asphalt":                 {without, "A\tONE\tAny\t%s\t384\t08 1500 grass,09 900 asphalt", 900},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			places := withoutFields("TIGHT", "FIRST", "SECOND", "THIRD", "FOURTH")
			places = strings.Replace(places, "A\tEDKB",
				strings.Replace(tc.field, "%s", "50.572\t8.630", 1)+"\nA\tEDKB", 1)

			plan := nearbyPlan(t, places, `Name="Diamond DA40D"`, `Name="`+tc.craft+`"`,
				`Type="DA40"`, `Type="`+tc.craft+`"`)

			got := 0
			if len(plan.Nearby) > 0 {
				got = plan.Nearby[0].LengthM
			}

			if got != tc.lengthM {
				t.Errorf("got %d, want %d", got, tc.lengthM)
			}
		})
	}
}

// A runway counts in the direction that needs more, as the wind may be from there,
// and the pilot's own before any listed.
func TestNearbyRunways(t *testing.T) {
	t.Parallel()

	p := New("test")
	p.mine.Runways = []MyRunway{{Code: "OWN", Name: "", LengthM: 900, Surface: distances.Asphalt}}
	craft := &craftFigures{Figures: distances.For(
		distances.Aircraft{
			Type:       "DA40",
			Name:       "DA40",
			MaxKg:      1150,
			FuelKgPerL: 0.84,
		},
		distances.Own{},
	)}
	runway := func(code, runways string) *distances.EndSums {
		field := &Airfield{ID: code, Coded: true, ElevationFt: new(384), Runways: runways}

		return craft.runwayAt(distances.Landing, p.endsOf(field), field, 1000, strip{})
	}

	level, sloped := runway("ONE", "08 1500 asphalt 0 0"), runway("ONE", "08 1500 asphalt 0 30")
	if sloped.LeftM >= level.LeftM {
		t.Errorf("%d m left on a slope, %d m without", sloped.LeftM, level.LeftM)
	}

	if own := runway(
		"OWN",
		"08 1500 asphalt 0 0",
	); own == nil || !own.Own ||
		own.AvailableM != 900 {
		t.Errorf("%+v", own)
	}

	craft = &craftFigures{
		Figures: distances.For(distances.Aircraft{Name: "Own design"}, distances.Own{}),
	}

	got := runway("ONE", "08 1500 asphalt 0 0 0 400")
	if got == nil || got.AvailableM != 1100 {
		t.Errorf("%+v", got)
	}
}

// Private airstrips are told by their codes in the United States alone.
func TestPrivate(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		code     string
		lat, lon float64
		want     bool
	}{
		{"TX64", 33, -97, true},
		{"30TA", 30, -97, true},
		{"6TX4", 30, -97, true},
		{"KT74", 30, -97, false},
		{"KS50", 47, -122, false},
		{"MX97", 21, -101, false},
		{"MO12", 38, -92, true},
		{"T74", 30, -97, false},
		{"KDTO", 33, -97, false},
		{"TO26", 45, 7, false},
		{"SD42", -7, -44, false},
	} {
		if got := (&place{Code: tc.code, Lat: tc.lat, Lon: tc.lon}).isPrivate(); got != tc.want {
			t.Errorf("%s: %t", tc.code, got)
		}
	}
}

// Each has the way there, and what is left above the minimum, as the flight has
// them with that airfield as its alternate.
func TestNearbyAsAlternate(t *testing.T) {
	t.Parallel()

	plan := nearbyPlan(t, aroundEDFE)
	got := &plan.Nearby[0]

	planned := nearbyPlan(
		t,
		aroundEDFE,
		"</PrimaryRoute>",
		`<Alternate To="`+flightplan.Position(
			50.272,
			8.630,
		)+`" ToType="Aerodrome" /></PrimaryRoute>`,
	)
	needed, field := planned.Flown.Needed, &planned.Fields[2]

	if got.NM != needed.Alternate.NM || got.Track != needed.Alternate.Track ||
		got.Minutes != needed.Alternate.Minutes || got.Fuel != needed.Diversion ||
		*got.Spare != *needed.Spare || *got.LeftM != field.Sums.Ends[0].LeftM ||
		got.LengthM != 1500 || *got.Left != tenth(plan.Fuel.Left-got.Fuel) ||
		*got.LeftMin >= plan.Fuel.LeftMin {
		t.Errorf("%+v, want %+v and %+v", got, needed, field.Sums.Ends[0])
	}
}

// An aircraft without figures has those with a runway as long as the shorter one
// that it is flown from and to, and one whose fuel nobody knows only what the way
// takes.
func TestNearbyUnknown(t *testing.T) {
	t.Parallel()

	plan := nearbyPlan(t, aroundEDFE, `Name="Diamond DA40D"`, `Name="Own design"`,
		`Type="DA40"`, `Type="ZZZZ"`)

	if got := codesOf(plan.Nearby); got != "TIGHT FIRST SECOND" {
		t.Errorf("got %q", got)
	}

	for _, one := range plan.Nearby {
		if one.LeftM != nil || one.LengthM < 800 || one.Tight {
			t.Errorf("%+v", one)
		}
	}

	plan = nearbyPlan(t, aroundEDFE,
		`<LoadingPoint Name="Main Fuel Tank" Weight="74.00" />`, "",
		`DefaultValue="74.00"`, `DefaultValue="0.00"`, `Capacity="77.00"`, `Capacity="0.00"`)

	if plan.Fuel != nil || len(plan.Nearby) != mostNearby {
		t.Fatalf("%+v, %+v", plan.Fuel, plan.Nearby)
	}

	for _, one := range plan.Nearby {
		if one.Spare != nil || one.Left != nil || one.LeftMin != nil || one.Fuel <= 0 {
			t.Errorf("%+v", one)
		}
	}
}

// nearbyText is the weather of a plan's airfields nearby, e.g. "EDXA look METAR EDXB".
func nearbyText(plan *Plan) string {
	out := make([]string, 0, len(plan.Nearby))

	for i := range plan.Nearby {
		one := &plan.Nearby[i]
		if one.Weather == nil {
			out = append(out, one.Airfield.ID+" none")

			continue
		}

		words := one.Airfield.ID + " " + string(one.Weather.Sky.State)
		if one.Weather.METAR != nil {
			words += " METAR " + one.Weather.METAR.Station
		}

		if one.Weather.TAF != nil {
			words += " TAF " + one.Weather.TAF.Station
		}

		out = append(out, words)
	}

	return strings.Join(out, ", ")
}

// Each alternate nearby has the weather of one station as the flight would be
// there, the nearest whose reports count: they are asked for as ideas, and told
// against the same minima as elsewhere.
func TestNearbyWeather(t *testing.T) {
	t.Parallel()

	p := New("test")

	_, err := p.airports(None{}, []byte(strings.NewReplacer(
		"FIRST", "EDXA", "SECOND", "EDXB", "THIRD", "EDXC",
	).Replace(aroundEDFE)))
	if err != nil {
		t.Fatal(err)
	}

	exampleOpen(t, p, exampleFile)

	// EDXA has the station of EDXB, 6 NM away, as EDXC has, and which has
	// its own.
	now, off := exampleAt(13, 52), exampleAt(14, 0)
	airIn(t, p, off, now, turning)

	step := func(asks, want string) Plan {
		t.Helper()

		got := planAt(t, p, off, now)
		checkWay(t, &got, nearbyText, asks, want)

		return got
	}

	// EDFE may come to take EDXB's: that changes its figures, as its own do.
	step("metar EDXB way", "EDXA unknown, EDXB unknown, EDXC unknown")
	takeReport(t, p, KindMETAR, "EDFE", "METAR EDFE"+fairMETAR, now)
	step("metar EDXB way", "EDXA unknown, EDXB unknown, EDXC unknown")
	takeReport(t, p, KindTAF, "EDFE", "TAF EDFE"+fairTAF, now)
	step("metar EDXB way, taf EDXB nearby", "EDXA unknown, EDXB unknown, EDXC unknown")
	takeReport(t, p, KindMETAR, "EDXB", "EDXB 201350Z 29006KT 9999 BKN009 15/12 Q1018", now)
	step("taf EDXB nearby", "EDXA look METAR EDXB, EDXB look METAR EDXB, EDXC look METAR EDXB")
	takeReport(t, p, KindTAF, "EDXB", "TAF EDXB"+fairTAF, now)

	got := step("", "EDXA look METAR EDXB TAF EDXB, EDXB look METAR EDXB TAF EDXB, "+
		"EDXC look METAR EDXB TAF EDXB")

	one := &got.Nearby[1]
	if s := skyText(&one.Weather.Sky); s !=
		"look 900 10000: ceiling 900 ft (below 1,500 ft for VFR)" {
		t.Error(s)
	}

	if there := *got.Fields[1].At + int64(one.Minutes)*60_000; one.Weather.At != there {
		t.Errorf("at %d, not %d", one.Weather.At, there)
	}

	// None of it counts in a figure.
	if field := &got.Fields[1]; field.METAR.Station != "EDFE" || field.TAF.Station != "EDFE" ||
		field.Sky.State != SkyFine {
		t.Errorf("%+v", field)
	}

	// Without a wind nobody knows when that is, nor is there a report long before
	// it, and nobody needs one long after it.
	still := planOf(t, p, 0, Picks{})
	if s := nearbyText(still); s != "EDXA none, EDXB none, EDXC none" {
		t.Errorf("in still air %q", s)
	}

	now = off.Add(-tafAhead)

	step("", "EDXA none, EDXB none, EDXC none")

	now = off.Add(3 * time.Hour)

	step("", "EDXA none, EDXB none, EDXC none")
}

// The station of an alternate nearby is the nearest at about its height, however
// many others are nearer.
func TestNearbyStation(t *testing.T) {
	t.Parallel()

	p := New("test")

	_, err := p.airports(None{}, []byte(strings.Replace(
		withoutFields("SECOND", "THIRD", "FOURTH", "TIGHT"), "A\tEDKB",
		"M\tEDXH\tHill\t50.282\t8.630\t1900\t\n"+
			"M\tEDXI\tHill\t50.292\t8.630\t1900\t\n"+
			"M\tEDXJ\tHill\t50.302\t8.630\t1900\t\n"+
			"M\tEDXL\tValley\t50.312\t8.630\t400\t\n"+
			"M\tEDXM\tValley\t50.322\t8.630\t400\t\nA\tEDKB", 1)))
	if err != nil {
		t.Fatal(err)
	}

	exampleOpen(t, p, exampleFile)

	now, off := exampleAt(13, 52), exampleAt(14, 0)
	airIn(t, p, off, now, turning)

	got := planAt(t, p, off, now)
	if s := askedBeside(&got); s != "metar EDXH way, metar EDXL nearby, taf EDXL nearby" {
		t.Errorf("asks %q", s)
	}

	if s := nearbyText(&got); s != "FIRST unknown" {
		t.Error(s)
	}
}
