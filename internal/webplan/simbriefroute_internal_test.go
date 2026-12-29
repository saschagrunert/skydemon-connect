package webplan

import (
	"bytes"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// exampleAnswer is a made-up answer of SimBrief's, EDKB-EDFE via SGB in the
// example's D-EXXX, made and departing on 2026-06-20.
func exampleAnswer(t *testing.T) []byte {
	t.Helper()

	b, err := os.ReadFile("testdata/simbrief.json")
	if err != nil {
		t.Fatal(err)
	}

	return b
}

// examplePlan is the plan of exampleAnswer.
func examplePlan(t *testing.T) *simbrief.Plan {
	t.Helper()

	p, err := simbriefPlan(exampleAnswer(t))
	if err != nil {
		t.Fatal(err)
	}

	return p
}

// exampleNow is when the example's plans are opened: before they depart.
func exampleNow() time.Time { return time.Date(2026, time.June, 20, 13, 0, 0, 0, time.UTC) }

// The files of the example's two aircraft.
const (
	exampleDA40 = "Diamond DA40D (D-EXXX).aircraft"
	exampleC172 = "Cessna 172 (D-EYYY).aircraft"
)

// exampleCraft is the aircraft of an example's file, as an opened one,
// changed by with first.
func exampleCraft(t *testing.T, name string, with ...string) *craft {
	t.Helper()

	b := exampleText(t, name, with...)

	a, err := flightplan.ParseAircraft(bytes.NewReader(b))
	if err != nil {
		t.Fatal(err)
	}

	// Its element, without the file's declaration.
	_, element, _ := strings.Cut(string(b), "<Aircraft ")

	return &craft{
		Head:  Aircraft{ID: name, Name: a.Name, Registration: a.Registration, Type: a.Type},
		Plane: a, XML: []byte("<Aircraft " + strings.TrimSpace(element)),
	}
}

// The route of a SimBrief plan is the one SkyDemon would open, with all of
// the pilot's aircraft in it, of its cruise profiles about as fast as
// SimBrief's cruise the one of the nearest burn, SimBrief's fuel and payload,
// and what was done told.
func TestSimBriefRoute(t *testing.T) {
	t.Parallel()

	da40 := exampleCraft(t, exampleDA40)

	made, err := simbriefRoute(examplePlan(t),
		[]*craft{exampleCraft(t, exampleC172), da40}, nil)
	if err != nil {
		t.Fatal(err)
	}

	r := made.Route
	if made.Craft != da40 || r.Profile == nil || r.AircraftReferred ||
		!bytes.Contains(made.Data, da40.XML) || len(r.Points) != 3 || r.LevelFt != 4500 ||
		r.CruiseProfile != "65 %" || len(r.Alternates) != 1 || !r.VFR ||
		!r.Departure.Equal(exampleNow().Add(time.Hour)) {
		t.Errorf("%+v of\n%s", r, made.Data)
	}

	// 60 kg of diesel, and what can't be used, of both tanks.
	fuel := 0.0

	for _, l := range r.Loads {
		if l.Fuel {
			fuel += l.Amount
		}
	}

	if len(r.Loads) != 7 || fuel < 60 || fuel > 90 {
		t.Errorf("loads: %+v", r.Loads)
	}

	want := []Note{
		{NoteAircraft, "Your Diamond DA40D (D-EXXX), by SimBrief's registration.", false},
		{
			NoteCruise,
			"Cruise profile: 65 %, 115 kt at 4,500 ft, closest to SimBrief's 120 kt and 17.9 L/h.",
			false,
		},
		{
			NoteFuel, "Fuel and payload from SimBrief: 60 kg (71.4 L) plus its 6 L unusable, " +
				"1 passenger of 80 kg besides the pilot, 10 kg of baggage.", false,
		},
		{NoteAlternate, "SimBrief's alternate EDFM is the route's alternate.", false},
	}
	if !slices.Equal(textsOf(made.Notes), want) {
		t.Errorf("notes: %+v", made.Notes)
	}
}

// What the plan and the aircraft don't agree on is told of the whole route,
// too.
func TestSimBriefRouteCompared(t *testing.T) {
	t.Parallel()

	plan := examplePlan(t)
	plan.MaxTakeoffKg = 1400

	made, err := simbriefRoute(plan, []*craft{exampleCraft(t, exampleDA40)}, nil)
	if err != nil {
		t.Fatal(err)
	}

	if text := textOf(textsOf(made.Notes), "maximum takeoff weight"); !strings.Contains(
		text, "SimBrief plans with 1,400 kg") {
		t.Errorf("%+v", made.Notes)
	}
}

// textsOf are notes as the page gets them where all of them are true.
func textsOf(notes []told) []Note {
	out := make([]Note, 0, len(notes))
	for _, one := range notes {
		out = append(out, one.Note)
	}

	return out
}

// Without the pilot's aircraft the route opens all the same, and says whose
// file is missing.
func TestSimBriefRouteWithout(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		crafts []*craft
		want   string
	}{
		{
			nil, "SimBrief planned it for DEXXX of type DA40. " +
				"Open your aircraft from SkyDemon to see time and fuel.",
		},
		{
			[]*craft{exampleCraft(t, exampleC172)},
			"SimBrief planned it for DEXXX of type DA40, which none of your aircraft here is. " +
				"Open its file to see time and fuel.",
		},
	} {
		made, err := simbriefRoute(examplePlan(t), tc.crafts, nil)
		if err != nil {
			t.Fatal(err)
		}

		if made.Craft != nil || made.Route.Profile != nil || made.Route.AircraftReferred ||
			len(made.Route.Loads) != 0 || len(made.Notes) != 2 ||
			made.Notes[0].Note != (Note{NoteAircraft, tc.want, true}) {
			t.Errorf("%+v, %+v, want %s", made.Notes, made.Route, tc.want)
		}
	}
}

// Which aircraft was taken and why, and whether that is to check.
func TestMatchedCraft(t *testing.T) {
	t.Parallel()

	da40 := exampleCraft(t, exampleDA40)
	heavy := exampleCraft(t, exampleDA40, `Name="Diamond DA40D"`, `Name="DA40 NG"`,
		`MaximumWeight="1150`, `MaximumWeight="1200`)
	other := exampleCraft(t, exampleC172, "D-EYYY", "D-EXXX")
	wrong := exampleCraft(t, exampleDA40, `Name="Diamond DA40D"`, `Name="DA40 wrong"`,
		"D-EXXX", "D-EYYY")

	const among = "of your 2 aircraft with the registration D-EXXX the "

	for name, tc := range map[string]struct {
		change func(p *simbrief.Plan)
		crafts []*craft
		taken  int
		want   string
		check  bool
	}{
		"registration": {
			func(*simbrief.Plan) {},
			[]*craft{wrong, da40},
			1,
			"Your Diamond DA40D (D-EXXX), by SimBrief's registration.", false,
		},
		"other type": {
			func(p *simbrief.Plan) { p.AircraftType = "BE36" },
			[]*craft{da40},
			0,
			"Your Diamond DA40D (D-EXXX) has SimBrief's registration, but is of type DA40, " +
				"not BE36.", true,
		},
		"type of two": {
			func(*simbrief.Plan) {},
			[]*craft{other, da40},
			1,
			"Your Diamond DA40D (D-EXXX), " + among + "only one of type DA40.", false,
		},
		"weight": {
			func(*simbrief.Plan) {},
			[]*craft{da40, heavy},
			1,
			"Your DA40 NG (D-EXXX), " + among + "one whose maximum weight fits SimBrief's.", false,
		},
		"alike": {
			func(p *simbrief.Plan) { p.AirframeID = "" },
			[]*craft{da40, heavy},
			0,
			"Your Diamond DA40D (D-EXXX), " + among + "first of 2 of type DA40.", true,
		},
		"model": {
			func(p *simbrief.Plan) { p.AircraftType = "C172R" },
			[]*craft{da40, other},
			1,
			"Your Cessna 172 (D-EXXX), " + among + "one closest to SimBrief's type C172R.", true,
		},
		"no type": {
			func(p *simbrief.Plan) { p.AircraftType, p.AirframeID = "", "" },
			[]*craft{da40, other},
			0,
			"Your Diamond DA40D (D-EXXX), " + among + "first.", true,
		},
		"by type": {
			func(p *simbrief.Plan) { p.Registration = "N040SB" },
			[]*craft{other, da40},
			1,
			"Your Diamond DA40D (D-EXXX), as your only aircraft of type DA40: " +
				"SimBrief planned it for N040SB of type DA40.", true,
		},
	} {
		p := examplePlan(t)
		tc.change(p)

		got, notes := matchedCraft(p, tc.crafts)
		if got != tc.crafts[tc.taken] || len(notes) != 1 ||
			notes[0].Note != (Note{NoteAircraft, tc.want, tc.check}) {
			t.Errorf("%s: %+v", name, notes)
		}
	}
}

// What a plan says of itself: its procedures and an alternate that can't be
// read.
func TestPlanNotes(t *testing.T) {
	t.Parallel()

	p := examplePlan(t)
	p.Procedures = simbrief.Procedures{
		SID: "ABCDE1A", SIDVia: "FGHIJ", SIDTo: "ABCDE", Runway: "29",
		STAR: "", Via: "", STARTo: "", ArrivalRunway: "",
	}
	p.Alternate = nil
	p.AlternateErr = &simbrief.AlternateError{Ident: "", Err: errNoOneRoute}

	want := []Note{
		{
			NoteProcedures, "SimBrief's SID ABCDE1A via FGHIJ to ABCDE (runway 29) isn't " +
				"counted here, as the plan doesn't tell its points. Load it in the avionics.",
			false,
		},
		{NoteAlternate, "The alternate ZZZZ is left out: it isn't one route.", true},
	}
	if got := textsOf(planNotes(p)); !slices.Equal(got, want) {
		t.Errorf("%+v", got)
	}

	p.Procedures = simbrief.Procedures{
		SID: "", SIDVia: "", SIDTo: "", Runway: "29",
		STAR: "UVWXY2B", Via: "UVWXY", STARTo: "KLMNO", ArrivalRunway: "11",
	}

	want[0].Text = "SimBrief's STAR UVWXY2B via UVWXY to KLMNO isn't counted here, as the " +
		"plan doesn't tell its points. Load it in the avionics."
	if got := textsOf(planNotes(p)); !slices.Equal(got, want) {
		t.Errorf("a STAR alone: %+v", got)
	}
}

// What the plan and the aircraft don't agree on, or the plan doesn't have,
// is told to check.
func TestSimBriefNotes(t *testing.T) {
	t.Parallel()

	da40 := exampleCraft(t, exampleDA40).Plane

	for name, tc := range map[string]struct {
		change func(p *simbrief.Plan)
		notes  func(p *simbrief.Plan, plane *flightplan.Aircraft) []told
		want   Note
	}{
		"weight": {
			func(p *simbrief.Plan) { p.MaxTakeoffKg = 1400 }, comparedNotes,
			Note{NoteWeight, "SimBrief plans with 1,400 kg maximum takeoff weight, " +
				"your Diamond DA40D in SkyDemon has 1,150 kg: check the aircraft.", true},
		},
		"airspeed": {
			func(p *simbrief.Plan) { p.CruiseKt = 170 }, comparedNotes,
			Note{NoteCruise, "SimBrief plans with 170 kt cruise airspeed, the closest of your " +
				"Diamond DA40D in SkyDemon is 123 kt: check the aircraft.", true},
		},
		"no airspeed": {
			func(p *simbrief.Plan) { p.CruiseKt = 0 },
			func(p *simbrief.Plan, plane *flightplan.Aircraft) []told {
				return cruiseNotes(p, plane, nil)
			},
			Note{NoteCruise, "SimBrief's plan gives no cruise airspeed, so your aircraft's " +
				"first cruise profile is taken.", true},
		},
		"burn": {
			func(p *simbrief.Plan) { p.BurnKg = 16 },
			func(p *simbrief.Plan, plane *flightplan.Aircraft) []told {
				inGallons := *plane
				inGallons.FuelShown = flightplan.FuelShownUSGallons

				return cruiseNotes(p, &inGallons, nil)
			},
			Note{NoteCruise, "Cruise profile: 75 %, 123 kt at 4,500 ft, closest to SimBrief's " +
				"120 kt and 5 gal/h.", false},
		},
		"no loads": {
			func(p *simbrief.Plan) {
				p.Fuel, p.Payload = simbrief.Fuel{}, simbrief.Payload{}
			}, loadNotes,
			Note{NoteFuel, "Fuel and payload: SkyDemon's defaults, as SimBrief's plan gives " +
				"neither.", true},
		},
	} {
		p := examplePlan(t)
		tc.change(p)

		if got := textsOf(tc.notes(p, da40)); !slices.Equal(got, []Note{tc.want}) {
			t.Errorf("%s: %+v", name, got)
		}
	}
}

// The page reads the file it made of a plan as any other of SkyDemon's: it
// counts the fuel needed, but says that the way of the plan's SID and STAR
// may be missing. A VFR one has none.
func TestSimBriefFileNotes(t *testing.T) {
	t.Parallel()

	const note = "This route was made of a SimBrief plan: if that had a SID or a STAR, their " +
		"way isn't in it."

	for _, tc := range []struct {
		name, rules string
		want        bool
	}{
		{"EDKB-EDFE (SimBrief, sim only).flightplan", "Ifr", true},
		{"SimBrief.flightplan", "Ifr", true},
		{"SimBrief.flightplan", "Vfr", false},
		{exampleFile, "Ifr", false},
	} {
		data, err := os.ReadFile(exampleDir + exampleFile)
		if err != nil {
			t.Fatal(err)
		}

		p := New("test")
		testOpen(t, p, tc.name, bytes.Replace(data, []byte(`Rules="Vfr"`),
			[]byte(`Rules="`+tc.rules+`"`), 1))

		got := planOf(t, p, 0, Picks{})
		has := slices.Contains(got.Notes, Note{Code: NoteProcedures, Text: note, Check: false})

		if has != tc.want || got.Flown.Needed == nil {
			t.Errorf("%s, %s: %+v", tc.name, tc.rules, got.Notes)
		}
	}
}
