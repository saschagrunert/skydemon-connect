package simbrief

import (
	"bytes"
	"math"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// An IFR plan's route leaves out its SID's fixes but the last and all
// its STAR's, and names both, the SID with its runway, the STAR with the
// fix it is joined at; its fuel and payload come in kg, of SimBrief's
// pounds. As VFR, the same navlog keeps every fix, without procedures.
func TestDecodeOFPProcedures(t *testing.T) {
	t.Parallel()

	b := readFixture(t, "ofp-ifr.json")

	p, err := decodeOFP(b)
	if err != nil {
		t.Fatal(err)
	}

	want := "KAAA:Aerodrome > BRAVO:Unknown > CHRLY:RadioAid > DELTA:Unknown > " +
		"KBBB:Aerodrome"
	if got := identsOf(p.Points); got != want || p.VFR || !p.FlightLevel {
		t.Errorf("points %s, want %s; %+v", got, want, p)
	}

	if got := p.Procedures.String(); got != "SID ALPHA2 (runway 16R), STAR DELTA3 via DELTA" {
		t.Errorf("procedures %q", got)
	}

	if !p.FuelKnown || math.Abs(p.FuelKg-500*kgPerLb) > 1e-9 || !p.PayloadKnown ||
		p.Passengers != 3 || math.Abs(p.PassengerKg-190*kgPerLb) > 1e-9 ||
		math.Abs(p.CargoKg-60*kgPerLb) > 1e-9 {
		t.Errorf("loads %+v", p)
	}

	p, err = decodeOFP(bytes.Replace(b, []byte(`"flight_rules": "I"`),
		[]byte(`"flight_rules": "V"`), 1))
	if err != nil {
		t.Fatal(err)
	}

	want = "KAAA:Aerodrome > ALPHA:Unknown > BRAVO:Unknown > CHRLY:RadioAid > DELTA:Unknown > " +
		"ECHOO:Unknown > FOXXY:Unknown > KBBB:Aerodrome"
	if got := identsOf(p.Points); got != want || !p.VFR || p.Procedures != (Procedures{}) {
		t.Errorf("VFR: points %s, want %s; %+v", got, want, p.Procedures)
	}

	// The VFR fixture, in kg, has neither fuel nor payload.
	p, err = decodeOFP(readFixture(t, "ofp.json"))
	if err != nil || p.FuelKnown || p.PayloadKnown {
		t.Errorf("no loads: %+v, %v", p, err)
	}
}

// navFixes are fixes of the idents, those after a * a SID's or STAR's,
// each reached by via.
func navFixes(via string, idents ...string) []navFix {
	out := make([]navFix, 0, len(idents))

	for _, id := range idents {
		sidStar := id[0] == '*'
		if sidStar {
			id = id[1:]
		}

		out = append(out, navFix{Ident: id, sidStar: sidStar, via: via})
	}

	return out
}

// navlog are the fixes of the parts, each of a via and its fixes as
// navFixes has them.
func navlog(parts ...[]navFix) []navFix {
	var out []navFix
	for _, p := range parts {
		out = append(out, p...)
	}

	return out
}

// Which fixes stay of the SID's and the STAR's, and what is named.
func TestProcedures(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name  string
		fixes []navFix
		want  []string
		proc  Procedures
	}{
		{"none", navFixes("J1", "A", "B"), []string{"A", "B"}, Procedures{}},
		// An airway's fixes, never flagged, are no procedure's, also at
		// either end.
		{
			"airways at both ends", navlog(
				navFixes("J1", "A", "B"), navFixes("J2", "C"), navFixes("J3", "D", "E"),
			),
			[]string{"A", "B", "C", "D", "E"},
			Procedures{},
		},
		{"empty", nil, []string{}, Procedures{}},
		// As SimBrief's plan has them: the SID's last fix and the
		// STAR's first, where it starts, not flagged.
		{
			"SID's last and STAR's entry not flagged", navlog(
				navFixes("SID1", "*S1", "*S2", "S3"), navFixes("J1", "E1", "E2"),
				navFixes("J2", "E3"), navFixes("STAR2", "*T1", "*T2"),
			),
			[]string{"S3", "E1", "E2", "E3"},
			Procedures{SID: "SID1", STAR: "STAR2", Via: "E3"},
		},
		// One reached via a SID's or STAR's name between its flagged
		// ones is one of its fixes too.
		{
			"not flagged among them", navlog(
				navFixes("SID1", "*S1", "S2", "*S3", "S4"), navFixes("J1", "E1"),
				navFixes("STAR2", "T1", "*T2", "T3", "*T4"),
			),
			[]string{"S4", "E1"},
			Procedures{SID: "SID1", STAR: "STAR2", Via: "E1"},
		},
		{
			"SID's last and STAR's entry flagged", navlog(
				navFixes("SID1", "*S1", "*S2"), navFixes("J1", "E1", "*E2"),
				navFixes("STAR2", "*T1", "*T2"),
			),
			[]string{"S2", "E1", "E2"},
			Procedures{SID: "SID1", STAR: "STAR2", Via: "E2"},
		},
		{
			"SID and STAR", navlog(
				navFixes("SID1", "*S1", "*S2"), navFixes("J1", "E1"),
				navFixes("STAR2", "*T1", "*T2"),
			),
			[]string{"S2", "E1"},
			Procedures{SID: "SID1", STAR: "STAR2", Via: "E1"},
		},
		{
			"SID alone", navFixes("SID1", "*S1", "*S2"),
			[]string{"S2"},
			Procedures{SID: "SID1"},
		},
		{
			"SID alone, its last not flagged", navlog(
				navFixes("SID1", "*S1", "S2"), navFixes("J1", "E1"),
			),
			[]string{"S2", "E1"},
			Procedures{SID: "SID1"},
		},
		// A run of one name is a procedure's with any of its fixes
		// flagged, not only the first or the last.
		{
			"SID's first not flagged", navlog(
				navFixes("SID1", "S1", "*S2", "S3"), navFixes("J1", "E1"),
			),
			[]string{"S3", "E1"},
			Procedures{SID: "SID1"},
		},
		// Only the SID's name is the SID's: a fix reached via it later
		// on stays.
		{
			"SID's name en route", navlog(
				navFixes("SID1", "*S1"), navFixes("J1", "E1"), navFixes("SID1", "X"),
			),
			[]string{"S1", "E1", "X"},
			Procedures{SID: "SID1"},
		},
		{
			"STAR alone", navlog(navFixes("DCT", "E1"), navFixes("STAR2", "*T1", "*T2")),
			[]string{"E1"},
			Procedures{STAR: "STAR2", Via: "E1"},
		},
		{
			"STAR's last not flagged", navlog(
				navFixes("J1", "E1"), navFixes("STAR2", "*T1", "T2"),
			),
			[]string{"E1"},
			Procedures{STAR: "STAR2", Via: "E1"},
		},
		// A procedure's fix elsewhere is en route.
		{
			"flagged fix between airways", navlog(
				navFixes("J1", "A"), navFixes("PROC1", "*X"), navFixes("J2", "B"),
			),
			[]string{"A", "X", "B"},
			Procedures{},
		},
		{
			"another procedure's fix en route", navlog(
				navFixes("J1", "E1"), navFixes("PROC1", "*X"), navFixes("STAR2", "*T1", "*T2"),
			),
			[]string{"E1", "X"},
			Procedures{STAR: "STAR2", Via: "X"},
		},
		// The STAR starts at the SID's last fix.
		{
			"SID straight into the STAR", navlog(
				navFixes("SID1", "*A", "*B"), navFixes("STAR1", "*C", "*D"),
			),
			[]string{"B"},
			Procedures{SID: "SID1", STAR: "STAR1", Via: "B"},
		},
		{
			"SID straight into the STAR, not flagged", navlog(
				navFixes("SID1", "*A", "B"), navFixes("STAR1", "C", "*D"),
			),
			[]string{"B"},
			Procedures{SID: "SID1", STAR: "STAR1", Via: "B"},
		},
		// A procedure reached direct, which the avionics can't load by
		// name, keeps its fixes.
		{
			"SID reached direct, unnamed", navlog(
				navFixes("DCT", "*S1", "*S2", "E1"), navFixes("J1", "E2"),
			),
			[]string{"S1", "S2", "E1", "E2"},
			Procedures{},
		},
		{
			"STAR reached direct, unnamed", navlog(
				navFixes("J1", "E1"), navFixes("DCT", "E2", "*T1", "*T2"),
			),
			[]string{"E1", "E2", "T1", "T2"},
			Procedures{},
		},
		{
			"one STAR fix reached direct", navlog(navFixes("J1", "E1"), navFixes("DCT", "*X")),
			[]string{"E1", "X"},
			Procedures{},
		},
		{
			"no via", navlog(navFixes("", "*S1", "E1"), navFixes("J1", "E2"), navFixes("", "*T1")),
			[]string{"S1", "E1", "E2", "T1"},
			Procedures{},
		},
	} {
		got, proc := procedures(tc.fixes)

		idents := make([]string, 0, len(got))
		for _, f := range got {
			idents = append(idents, f.Ident)
		}

		if !slices.Equal(idents, tc.want) || proc != tc.proc {
			t.Errorf("%s: %v %+v, want %v %+v", tc.name, idents, proc, tc.want, tc.proc)
		}
	}
}

func TestProceduresString(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		p    Procedures
		want string
	}{
		{Procedures{}, ""},
		{
			Procedures{SID: "LAVAA5", Runway: "10R", STAR: "HELNS5", Via: "SEA"},
			"SID LAVAA5 (runway 10R), STAR HELNS5 via SEA",
		},
		{Procedures{SID: "LAVAA5"}, "SID LAVAA5"},
		{Procedures{STAR: "HELNS5"}, "STAR HELNS5"},
		// A runway or a fix without its procedure is none.
		{Procedures{Runway: "10R", Via: "SEA"}, ""},
	} {
		if got := tc.p.String(); got != tc.want {
			t.Errorf("%+v: %q, want %q", tc.p, got, tc.want)
		}
	}
}

// The fuel and payload are taken only where the OFP gives all of each,
// in units it names, within bounds.
func TestLoadsOf(t *testing.T) {
	t.Parallel()

	n := func(v float64) number { return number{v: v, ok: true} }

	for _, tc := range []struct {
		name                string
		units               text
		fuel, count, each   number
		cargo               number
		fuelKg, eachKg      float64
		fuelKnown, paxKnown bool
	}{
		{"kg", "kgs", n(100), n(2), n(80), n(10), 100, 80, true, true},
		{"pounds", "LBS", n(100), n(2), n(80), n(10), 100 * kgPerLb, 80 * kgPerLb, true, true},
		{"no units", "", n(100), n(2), n(80), n(10), 0, 0, false, false},
		{"other units", "stones", n(100), n(2), n(80), n(10), 0, 0, false, false},
		{"no fuel", "kgs", number{}, n(2), n(80), n(10), 0, 80, false, true},
		{"fuel below 0", "kgs", n(-1), n(0), n(80), n(0), -1, 80, false, true},
		{"fuel too much", "kgs", n(2e6), n(0), n(80), n(0), 2e6, 80, false, true},
		{"no count", "kgs", n(1), number{}, n(80), n(10), 1, 0, true, false},
		{"half a passenger", "kgs", n(1), n(1.5), n(80), n(10), 1, 0, true, false},
		{"passengers below 0", "kgs", n(1), n(-1), n(80), n(10), 1, 0, true, false},
		{"too many", "kgs", n(1), n(1001), n(80), n(10), 1, 0, true, false},
		{"no weight", "kgs", n(1), n(1), number{}, n(10), 1, 0, true, false},
		{"no cargo", "kgs", n(1), n(1), n(80), number{}, 1, 0, true, false},
	} {
		var ofp apiOFP

		ofp.Params.Units = tc.units
		ofp.Fuel.PlanRamp = tc.fuel
		ofp.Weights.PaxCount, ofp.Weights.PaxWeight, ofp.Weights.Cargo = tc.count, tc.each, tc.cargo

		var p Plan

		loadsOf(&p, &ofp)

		near := func(a, b float64) bool { return math.Abs(a-b) < 1e-9 }

		if p.FuelKnown != tc.fuelKnown || tc.fuelKnown && !near(p.FuelKg, tc.fuelKg) ||
			p.PayloadKnown != tc.paxKnown || tc.paxKnown && (!near(p.PassengerKg, tc.eachKg) ||
			p.Passengers != int(tc.count.v)) {
			t.Errorf("%s: %+v", tc.name, p)
		}
	}
}

// testLoading is SkyDemon's DA40 of the testdata, with a loading point of
// no kind besides, by volume, diesel.
func testLoading() *flightplan.Aircraft {
	tank := func(name string) flightplan.LoadingPoint {
		return flightplan.LoadingPoint{
			Name:     name,
			Fuel:     true,
			Capacity: 77,
			Unusable: 3,
			Default:  74,
		}
	}

	return &flightplan.Aircraft{
		Name:         "Diamond DA40D",
		Registration: "D-EXXX",
		Points: []flightplan.LoadingPoint{
			tank("Auxiliary Fuel Tank"),
			{Name: "Pilot", Default: 80},
			{Name: "Row 1 Left"},
			{Name: "Front Passenger"},
			{Name: "Row 1 Right"},
			{Name: "Baggage", Default: 5},
			{Name: "Avionics bay", Default: 3},
			{Name: "Rear baggage", Default: 2},
			tank("Main Fuel Tank"),
		},
		FuelMass:   false,
		FuelKgPerL: 0.84,
	}
}

// amounts are the loads' amounts, to a hundredth, as written.
func amounts(loads []route.Load) []float64 {
	out := make([]float64, 0, len(loads))
	for _, l := range loads {
		out = append(out, math.Round(l.Amount*100)/100)
	}

	return out
}

// SimBrief's fuel goes into the mains first, in litres by the fuel's
// density, each tank up to its capacity; its passengers onto the seats,
// the front one first, never the pilot's; its cargo into the first
// baggage point. The rest keeps SkyDemon's defaults, and every loading
// point is there, in the aircraft's order. What doesn't fit is told.
func TestLoads(t *testing.T) {
	t.Parallel()

	p := &Plan{
		FuelKg: 100, FuelKnown: true, Passengers: 2, PassengerKg: 85, CargoKg: 12,
		PayloadKnown: true,
	}
	a := testLoading()

	loads, told := Loads(p, a)
	// 100 kg of diesel are 119.05 L: 74, its usable fuel, into the main,
	// the rest into the auxiliary tank.
	if got := amounts(loads); !slices.Equal(got,
		[]float64{45.05, 80, 85, 85, 0, 12, 3, 0, 74}) || loads[0].Name != "Auxiliary Fuel Tank" ||
		!loads[0].Fuel || loads[1].Fuel || !slices.Equal(told, []string{
		"Fuel: SimBrief's 100 kg as 119 L at 0.84 kg/L.",
		"Payload: SimBrief's 2 passengers of 85 kg, 12 kg of cargo.",
	}) {
		t.Errorf("%v, told %q", got, told)
	}

	// More than fits.
	p.FuelKg, p.Passengers = 200, 5

	loads, told = Loads(p, a)
	if got := amounts(loads); !slices.Equal(got, []float64{74, 80, 85, 85, 85, 12, 3, 0, 74}) ||
		!slices.Equal(told, []string{
			"Fuel: SimBrief's 200 kg as 238.1 L at 0.84 kg/L, of which 90.1 L don't fit in " +
				"the tanks.",
			"Payload: SimBrief's 5 passengers of 85 kg, 12 kg of cargo.",
			"2 passengers of them have no seat in SkyDemon's aircraft.",
		}) {
		t.Errorf("too much: %v, told %q", got, told)
	}

	// By mass, in kg; a co-pilot's seat first; no baggage point.
	a = &flightplan.Aircraft{
		Points: []flightplan.LoadingPoint{
			{Name: "Left Main", Fuel: true, Capacity: 60},
			{Name: "Row 2"},
			{Name: "Co-Pilot"},
			{Name: "Captain", Default: 90},
			{Name: "Right Main", Fuel: true, Capacity: 40},
			// Of no kind, last; never cargo's.
			{Name: "Cargo pod tank", Fuel: true, Capacity: 10},
			{Name: "Tip tank", Fuel: true, Capacity: 50},
		},
		FuelMass: true,
	}
	p = &Plan{
		FuelKg: 50, FuelKnown: true, Passengers: 1, PassengerKg: 70, CargoKg: 5,
		PayloadKnown: true,
	}

	loads, told = Loads(p, a)
	// The mains by their capacity, the tip tank none.
	if got := amounts(loads); !slices.Equal(got, []float64{30, 0, 70, 90, 20, 0, 0}) ||
		!slices.Equal(told, []string{
			"Fuel: SimBrief's 50 kg.", "Payload: SimBrief's 1 passenger of 70 kg, 5 kg of cargo.",
			"The cargo has no baggage loading point in SkyDemon's aircraft.",
		}) {
		t.Errorf("by mass: %v, told %q", got, told)
	}

	// Without the fuel and payload, or a density, SkyDemon's defaults.
	loads, told = Loads(&Plan{FuelKg: 10, FuelKnown: true}, &flightplan.Aircraft{
		Points: []flightplan.LoadingPoint{
			{Name: "Fuel", Fuel: true, Capacity: 50, Default: 20}, {Name: "Pilot", Default: 80},
		},
	})
	if got := amounts(loads); !slices.Equal(got, []float64{20, 80}) || !slices.Equal(told,
		[]string{
			"SimBrief's fuel isn't loaded: the fuel of SkyDemon's aircraft has no known density.",
			"SimBrief's plan gives no payload: the seats and baggage are as SkyDemon has them.",
		}) {
		t.Errorf("no density: %v, told %q", got, told)
	}

	loads, told = Loads(&Plan{}, &flightplan.Aircraft{Points: []flightplan.LoadingPoint{
		{Name: "Fuel", Fuel: true, Capacity: 50, Default: 20},
	}})
	if got := amounts(loads); !slices.Equal(got, []float64{20}) || told[0] !=
		"SimBrief's plan gives no block fuel: the tanks are as SkyDemon fills them." {
		t.Errorf("no fuel: %v, told %q", got, told)
	}

	// Just more than the tanks' usable fuel is told, just less fits.
	for _, tc := range []struct {
		kg   float64
		want string
	}{
		{100.06, "Fuel: SimBrief's 100.1 kg, of which 0.1 kg don't fit in the tanks."},
		{100.04, "Fuel: SimBrief's 100 kg."},
	} {
		_, told = Loads(&Plan{FuelKg: tc.kg, FuelKnown: true}, &flightplan.Aircraft{
			Points: []flightplan.LoadingPoint{
				{Name: "Main", Fuel: true, Capacity: 105, Unusable: 5},
			},
			FuelMass: true,
		})
		if told[0] != tc.want {
			t.Errorf("%v kg: told %q", tc.kg, told[0])
		}
	}

	// The mains first, also of names such as "Main1" or "L_Main", then the
	// centre, then the auxiliary tanks.
	loads, _ = Loads(&Plan{FuelKg: 70, FuelKnown: true}, &flightplan.Aircraft{
		Points: []flightplan.LoadingPoint{
			{Name: "Aux", Fuel: true, Capacity: 50},
			{Name: "Center", Fuel: true, Capacity: 30},
			{Name: "Main1", Fuel: true, Capacity: 10},
			{Name: "L_Main", Fuel: true, Capacity: 10},
		},
		FuelMass: true,
	})
	if got := amounts(loads); !slices.Equal(got, []float64{20, 30, 10, 10}) {
		t.Errorf("by kind: %v", got)
	}

	// A tank of no kind comes after the mains.
	loads, _ = Loads(&Plan{FuelKg: 30, FuelKnown: true}, &flightplan.Aircraft{
		Points: []flightplan.LoadingPoint{
			{Name: "Fuel", Fuel: true, Capacity: 50}, {Name: "Main", Fuel: true, Capacity: 50},
		},
		FuelMass: true,
	})
	if got := amounts(loads); !slices.Equal(got, []float64{0, 30}) {
		t.Errorf("of no kind: %v", got)
	}

	// No passengers, a cargo of none: nobody is told missing.
	_, told = Loads(
		&Plan{FuelKnown: true, PayloadKnown: true, PassengerKg: 80},
		&flightplan.Aircraft{
			Points: []flightplan.LoadingPoint{{Name: "Pilot", Default: 80}}, FuelMass: true,
		},
	)
	if !slices.Equal(told, []string{
		"SimBrief's fuel isn't loaded: SkyDemon's aircraft has no tanks.",
		"Payload: SimBrief's 0 passengers, 0 kg of cargo.",
	}) {
		t.Errorf("none: told %q", told)
	}
}

// testSeats is an aircraft of loading points of the names, the first
// holding 80 kg by default, the others others.
func testSeats(others float64, names ...string) *flightplan.Aircraft {
	a := &flightplan.Aircraft{}

	for i, name := range names {
		def := others
		if i == 0 {
			def = 80
		}

		a.Points = append(a.Points, flightplan.LoadingPoint{Name: name, Default: def})
	}

	return a
}

// A solo plan leaves the pilot's seat as SkyDemon has it, whatever its
// name, as the EFB app's Load tells it: the pilot's own, the front row the
// pilot sits in, the first row's left seat; without one named so, the
// first seat, which is told. A passenger goes beside the pilot, into the
// front row as well, adding to it.
func TestLoadsPilotSeat(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name   string
		points []string
		// solo and one are the amounts without passengers and with one
		// of 85 kg, the first point's default 80, the others' 5, which the
		// pilot's keeps.
		solo, one []float64
		told      string
	}{
		{"pilot", []string{"Pilot", "Passenger"}, []float64{80, 0}, []float64{80, 85}, ""},
		{
			"pilot on the right",
			[]string{"Pilot (Right Front)", "Rear seats"},
			[]float64{80, 0},
			[]float64{80, 85},
			"",
		},
		{
			"front row",
			[]string{"Front seats", "Rear seats"},
			[]float64{80, 0},
			[]float64{165, 0},
			"",
		},
		{
			"pilot and co-pilot",
			[]string{"Pilot and co-pilot", "Rear seats"},
			[]float64{80, 0},
			[]float64{165, 0},
			"",
		},
		{
			"first row's left",
			[]string{"Row 1 Left", "Row 1 Right", "Row 2"},
			[]float64{80, 0, 0},
			[]float64{80, 85, 0},
			"",
		},
		{
			"left seat",
			[]string{"Left Seat", "Right Seat"},
			[]float64{80, 0},
			[]float64{80, 85},
			"SkyDemon's aircraft has no seat named the pilot's: Left Seat keeps its weight, " +
				"as the pilot's.",
		},
		{
			"front seat first",
			[]string{"Passenger 2", "Front Passenger"},
			[]float64{0, 5},
			[]float64{85, 5},
			"SkyDemon's aircraft has no seat named the pilot's: Front Passenger keeps its " +
				"weight, as the pilot's.",
		},
	} {
		a := testSeats(5, tc.points...)

		for passengers, want := range [][]float64{tc.solo, tc.one} {
			loads, told := Loads(&Plan{
				FuelKnown: true, Passengers: passengers, PassengerKg: 85, PayloadKnown: true,
			}, a)

			if got := amounts(loads); !slices.Equal(got, want) ||
				slices.Contains(told, tc.told) != (tc.told != "") {
				t.Errorf("%s, %d passengers: %v, told %q", tc.name, passengers, got, told)
			}
		}
	}

	// The front row holds the pilot and as many more as it has seats; the
	// first row is behind a pilot's seat of its own.
	for _, tc := range []struct {
		points     []string
		passengers int
		want       []float64
	}{
		{[]string{"Front seats", "Rear seats"}, 2, []float64{165, 85}},
		{[]string{"Seats 1, 2 and 3"}, 2, []float64{250}},
		{[]string{"Pilot", "Row 2", "Row 1"}, 1, []float64{80, 85, 0}},
	} {
		loads, told := Loads(&Plan{
			FuelKnown: true, Passengers: tc.passengers, PassengerKg: 85, PayloadKnown: true,
		}, testSeats(0, tc.points...))
		if got := amounts(loads); !slices.Equal(got, tc.want) || len(told) != 2 {
			t.Errorf("%v: %v, told %q", tc.points, got, told)
		}
	}

	// A pilot's seat kept empty, of an aircraft without a pilot's weight,
	// is told; the cargo goes into the one baggage point.
	loads, told := Loads(&Plan{FuelKnown: true, CargoKg: 20, PayloadKnown: true},
		&flightplan.Aircraft{Points: []flightplan.LoadingPoint{{Name: "Pilot"}, {Name: "Baggage"}}})
	if got := amounts(loads); !slices.Equal(got, []float64{0, 20}) || !slices.Contains(told,
		"The pilot's seat, Pilot, holds 0 kg: set your weight in SkyDemon.") {
		t.Errorf("empty pilot: %v, told %q", got, told)
	}

	// So is a front row, or the seat taken for the pilot's, that holds
	// nothing.
	for _, name := range []string{"Front seats", "Left Seat"} {
		_, told = Loads(&Plan{FuelKnown: true, PayloadKnown: true}, &flightplan.Aircraft{
			Points: []flightplan.LoadingPoint{{Name: name}, {Name: "Passenger 2"}},
		})
		if !slices.Contains(told, "The pilot's seat, "+name+
			", holds 0 kg: set your weight in SkyDemon.") {
			t.Errorf("%s empty: told %q", name, told)
		}
	}

	// A front row holding the pilot's weight is no empty seat.
	_, told = Loads(&Plan{FuelKnown: true, PayloadKnown: true}, testSeats(0, "Front seats"))
	if slices.ContainsFunc(told, func(s string) bool { return strings.Contains(s, "holds") }) {
		t.Errorf("a pilot's weight told: %q", told)
	}

	// Without any seat, the passengers have none.
	_, told = Loads(&Plan{FuelKnown: true, Passengers: 1, PassengerKg: 85, PayloadKnown: true},
		&flightplan.Aircraft{Points: []flightplan.LoadingPoint{{Name: "Avionics"}}})
	if !slices.Contains(told, "1 passenger of them have no seat in SkyDemon's aircraft.") {
		t.Errorf("no seat: told %q", told)
	}
}

// A payload told that isn't the passengers and cargo, beyond SimBrief's
// rounding, is taken for none, and said so.
func TestLoadsOfPayloadChecked(t *testing.T) {
	t.Parallel()

	n := func(v float64) number { return number{v: v, ok: true} }

	for _, tc := range []struct {
		payload number
		known   bool
	}{
		{number{}, true},
		{n(170), true},
		{n(170.9), true},
		// 1 % of a larger payload: SimBrief rounds each passenger.
		{n(171.5), true},
		{n(172), false},
		{n(100), false},
	} {
		var ofp apiOFP

		ofp.Params.Units = "kgs"
		ofp.Weights.PaxCount, ofp.Weights.PaxWeight, ofp.Weights.Cargo = n(2), n(80), n(10)
		ofp.Weights.Payload = tc.payload

		var p Plan

		loadsOf(&p, &ofp)

		if p.PayloadKnown != tc.known || p.PayloadOff == tc.known {
			t.Errorf("payload %+v: %+v", tc.payload, p)
		}
	}

	// Of a small payload, SimBrief's rounding is up to a kg.
	for payload, known := range map[float64]bool{50.8: true, 51.2: false} {
		var ofp apiOFP

		ofp.Params.Units = "kgs"
		ofp.Weights.PaxCount, ofp.Weights.PaxWeight, ofp.Weights.Cargo = n(0), n(80), n(50)
		ofp.Weights.Payload = n(payload)

		var p Plan

		loadsOf(&p, &ofp)

		if p.PayloadKnown != known {
			t.Errorf("payload %v: %+v", payload, p)
		}
	}

	_, told := Loads(&Plan{FuelKnown: true, PayloadOff: true}, &flightplan.Aircraft{
		Points: []flightplan.LoadingPoint{{Name: "Pilot", Default: 80}}, FuelMass: true,
	})
	if told[1] != "SimBrief's payload doesn't add up to its passengers and cargo: the seats "+
		"and baggage are as SkyDemon has them." {
		t.Errorf("told %q", told)
	}
}
