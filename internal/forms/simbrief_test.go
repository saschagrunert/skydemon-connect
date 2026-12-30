package forms_test

import (
	"fmt"
	"math"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// bonnCodes are openAIP's codes of the Bonn-Hangelar round's points:
// Bonn-Hangelar's and the Noervenich VOR's.
func bonnCodes(n int) []string {
	codes := make([]string, n)
	codes[1], codes[6] = "EDKB", "NVO"

	return codes
}

func simbrief(t *testing.T, p *forms.Plan) url.Values {
	t.Helper()

	s, err := p.SimBrief()
	if err != nil {
		t.Fatal(err)
	}

	u, err := url.Parse(s)
	if err != nil {
		t.Fatal(err)
	}

	if u.Scheme+"://"+u.Host+u.Path != forms.SimBriefURL {
		t.Errorf("URL %s", u)
	}

	return u.Query()
}

// A Bonn-Hangelar round in a DA40 D-EXXE at 2300 ft, as SimBrief
// takes it: the same values as VATSIM's form, the points to the second
// and by their codes, without the route's leading DCT, and the off-block
// time in UTC.
func TestSimBrief(t *testing.T) {
	t.Parallel()

	r := parseFile(t, "Bonn-Hangelar round.flightplan")
	r.Aircraft.Type, r.Aircraft.Registration, r.LevelFt = "DA40", "D-EXXE", 2300

	p, err := forms.New(&r, airports(), bonnCodes(len(r.Points)), now())
	if err != nil {
		t.Fatal(err)
	}

	want := "https://dispatch.simbrief.com/options/custom?orig=EDDK&dest=EDDK&type=DA40" +
		"&reg=D-EXXE&callsign=DEXXE&pax=1&units=KGS&cargo=0.005&fl=2300&flightrules=v" +
		"&date=28NOV26&deph=12&depm=25" +
		"&route=EDKB+DCT+503338N0071029E+DCT+503630N0064509E+DCT+504050N0063547E" +
		"+DCT+504137N0062505E+DCT+NVO"

	got, err := p.SimBrief()
	if err != nil || got != want {
		t.Errorf("SimBrief\n%s\nwant\n%s\n%v", got, want, err)
	}

	// The VATSIM form's values, its route to the minute.
	q := query(t, &p)
	if q.Get("aircraft") != "DA40" || q.Get("altitude") != "2300" ||
		q.Get("route") != "DCT EDKB DCT 5034N00710E DCT 5037N00645E DCT 5041N00636E"+
			" DCT 5042N00625E DCT NVO" ||
		!strings.HasPrefix(p.Message(), "(FPL-DEXXE-VG\n-DA40/L-N/N\n-EDDK1225\n") {
		t.Errorf("VATSIM's form %v, FPL %q", q, p.Message())
	}
}

// SimBrief gets the route's fuel at the start, less the unusable fuel, as
// the least on board at the gate, by the density of its fuel or by mass,
// and its baggage, both in the units of the pilot's latest SimBrief plan,
// to the whole kg or lb; what the route doesn't tell, or that rounds to
// none, is left out, and the units without either.
func TestSimBriefFuel(t *testing.T) {
	t.Parallel()

	// 231.75 L and 52.40 L of avgas less 10 L unusable, 274.15 L at
	// 0.7185 kg/L, 196.977 kg or 434 lb; 12 kg of baggage, or 26 lb.
	base := parseFile(t, "Test Airfield - Test Field.flightplan")

	for _, tc := range []struct {
		name   string
		change func(r *flightplan.Route)
		pounds bool
		want   string
	}{
		{"avgas", nil, false, "units=KGS&minfob=0.197&minfob_units=wgt&cargo=0.012"},
		{"avgas in pounds", nil, true, "units=LBS&minfob=0.434&minfob_units=wgt&cargo=0.026"},
		{
			"jet A", func(r *flightplan.Route) { r.Profile.FuelKgPerL = 0.8 }, false,
			"units=KGS&minfob=0.219&minfob_units=wgt&cargo=0.012",
		},
		{
			"by mass", func(r *flightplan.Route) { r.FuelMass = true }, false,
			"units=KGS&minfob=0.274&minfob_units=wgt&cargo=0.012",
		},
		{
			"by mass in pounds", func(r *flightplan.Route) { r.FuelMass = true }, true,
			"units=LBS&minfob=0.604&minfob_units=wgt&cargo=0.026",
		},
		{"a heavy one", func(r *flightplan.Route) {
			r.FuelMass = true
			r.Loads[0].Amount, r.Loads[4].Amount = 9269, 0
		}, false, "units=KGS&minfob=9.259&minfob_units=wgt&cargo=0.012"},
		{"a heavy one in pounds", func(r *flightplan.Route) {
			r.FuelMass = true
			r.Loads[0].Amount, r.Loads[4].Amount = 9269, 0
		}, true, "units=LBS&minfob=20.413&minfob_units=wgt&cargo=0.026"},
		{
			"no fuel", func(r *flightplan.Route) { r.Loads[0].Amount, r.Loads[4].Amount = 0, 0 },
			false, "units=KGS&cargo=0.012",
		},
		{"the unusable fuel only", func(r *flightplan.Route) {
			r.Loads[0].Amount, r.Loads[4].Amount = 10, 0
		}, false, "units=KGS&cargo=0.012"},
		{
			"no tanks", func(r *flightplan.Route) { r.Loads = r.Loads[1:4] }, false,
			"units=KGS&cargo=0.012",
		},
		{
			"litres only assumed", func(r *flightplan.Route) { r.FuelUnitKnown = false }, false,
			"units=KGS&cargo=0.012",
		},
		{
			"a fuel of no known density", func(r *flightplan.Route) { r.Profile.FuelKgPerL = 0 },
			false, "units=KGS&cargo=0.012",
		},
		{
			"no aircraft", func(r *flightplan.Route) { r.Profile = nil }, false,
			"units=KGS&cargo=0.012",
		},
		{
			"no baggage", func(r *flightplan.Route) { r.Loads[3].Amount = 0 }, true,
			"units=LBS&minfob=0.434&minfob_units=wgt",
		},
		{
			"half a kg of baggage", func(r *flightplan.Route) { r.Loads[3].Amount = 0.5 }, false,
			"units=KGS&minfob=0.197&minfob_units=wgt&cargo=0.001",
		},
		{
			"less", func(r *flightplan.Route) { r.Loads[3].Amount = 0.49 }, false,
			"units=KGS&minfob=0.197&minfob_units=wgt",
		},
		{
			"less than half a pound", func(r *flightplan.Route) { r.Loads[3].Amount = 0.2 }, true,
			"units=LBS&minfob=0.434&minfob_units=wgt",
		},
		{
			"negative", func(r *flightplan.Route) { r.Loads[3].Amount = -5 }, false,
			"units=KGS&minfob=0.197&minfob_units=wgt",
		},
		{"neither", func(r *flightplan.Route) {
			r.Loads[0].Amount, r.Loads[3].Amount, r.Loads[4].Amount = 0, 0, 0
		}, true, ""},
		{"not a number", func(r *flightplan.Route) {
			r.Loads[3].Amount, r.Profile.FuelKgPerL = math.NaN(), math.NaN()
		}, false, ""},
		{
			"more than any aircraft lifts", func(r *flightplan.Route) { r.Loads[3].Amount = 2e6 },
			false, "units=KGS&minfob=0.197&minfob_units=wgt",
		},
	} {
		r := base
		r.Loads = slices.Clone(base.Loads)
		profile := *base.Profile
		r.Profile = &profile

		if tc.change != nil {
			tc.change(&r)
		}

		p, err := forms.Draft(&r, airports(), nil, now())
		if err != nil {
			t.Fatal(err)
		}

		p.SimBriefPounds = tc.pounds

		got, err := p.SimBrief()
		if err != nil {
			t.Fatal(err)
		}

		want := "&pax=2&fl=8000&"
		if tc.want != "" {
			want = "&pax=2&" + tc.want + "&fl=8000&"
		}

		if !strings.Contains(got, want) {
			t.Errorf("%s: %s, want %s", tc.name, got, want)
		}
	}
}

// Of the pilot's SimBrief airframes known for SkyDemon's registration,
// the newest of SkyDemon's type or model, by SimBrief's type or the
// plan's ICAO type, or any for an aircraft of no type, goes by its
// Internal ID as the type, without reg, so that SimBrief's page keeps the
// link's values; one of SimBrief's own airframes by SimBrief's type, with
// reg. Without one, valid, SkyDemon's type and registration go. reg is
// left out where an airframe saved of another model is known, which it
// would select. The callsign goes in each, and the rest of the link
// stays.
func TestSimBriefAirframe(t *testing.T) {
	t.Parallel()

	r := parseFile(t, "Bonn-Hangelar round.flightplan")
	r.Aircraft.Registration, r.LevelFt = "D-EXXE", 2300

	rest := "&callsign=DEXXE&pax=1&units=KGS&cargo=0.005&fl=2300&flightrules=v" +
		"&date=28NOV26&deph=12&depm=25" +
		"&route=EDKB+DCT+503338N0071029E+DCT+503630N0064509E+DCT+504050N0063547E" +
		"+DCT+504137N0062505E+DCT+NVO"
	mayLoad := ": SimBrief may load your airframe's options over the link's"
	overLink := ", and load its options over the link's"
	saved := "123456_1582090020"
	own := "SimBrief's type C182 and the registration D-EXXE, as your latest SimBrief" +
		" plan of it was on SimBrief's own airframe"

	type airframes = []forms.SimBriefAirframe

	for _, tc := range []struct {
		name      string
		typ       string
		airframes airframes
		aircraft  string
		log       string
	}{
		{
			"by its ID", "T182",
			airframes{{ID: saved, Type: "C182", ICAO: "C182"}},
			"type=" + saved, "your airframe D-EXXE from SimBrief, by its ID",
		},
		{
			"of its type", "C182",
			airframes{{ID: saved, Type: "C182"}},
			"type=" + saved, "your airframe D-EXXE from SimBrief, by its ID",
		},
		{
			"of no type in SkyDemon", "",
			airframes{{ID: saved, Type: "C182"}},
			"type=" + saved, "your airframe D-EXXE from SimBrief, by its ID",
		},
		{
			"of SimBrief's type", "C208",
			airframes{{ID: saved, Type: "C208", ICAO: "C210"}},
			"type=" + saved, "your airframe D-EXXE from SimBrief, by its ID",
		},
		{
			"of the plan's ICAO type", "C210",
			airframes{{ID: saved, Type: "C208", ICAO: "C210"}},
			"type=" + saved, "your airframe D-EXXE from SimBrief, by its ID",
		},
		{
			"of neither", "BE36",
			airframes{{ID: saved, Type: "C208", ICAO: "C210"}},
			"type=BE36",
			"D-EXXE's type BE36, without the registration, which would select your saved" +
				" airframe of it, a C208 (ICAO C210)" + overLink,
		},
		{
			"the newest of its type", "BE36",
			airframes{
				{ID: "123456_3", Type: "C182"},
				{ID: "123456_2", Type: "BE36"},
				{ID: "123456_1", Type: "BE36"},
			},
			"type=123456_2", "your airframe D-EXXE from SimBrief, by its ID",
		},
		{
			"SimBrief's type", "T182",
			airframes{{ID: "", Type: "C182", ICAO: "C182"}},
			"type=C182&reg=D-EXXE", own,
		},
		{
			"SimBrief's type, not the ICAO type", "C210",
			airframes{{ID: "", Type: "C208", ICAO: "C210"}},
			"type=C208&reg=D-EXXE",
			"SimBrief's type C208 and the registration D-EXXE, as your latest SimBrief" +
				" plan of it was on SimBrief's own airframe",
		},
		{
			"an invalid ID", "T182",
			airframes{{ID: "1582090020", Type: "C182"}},
			"type=C182&reg=D-EXXE", own,
		},
		{
			"another type", "BE36",
			airframes{{ID: saved, Type: "C182"}},
			"type=BE36",
			"D-EXXE's type BE36, without the registration, which would select your saved" +
				" airframe of it, a C182" + overLink,
		},
		{
			"other types", "BE36",
			airframes{{ID: "", Type: "C182"}, {ID: saved}, {ID: "123456_1", ICAO: "DA40"}},
			"type=BE36",
			"D-EXXE's type BE36, without the registration, which would select one of your" +
				" saved airframes of it, one of no type known and a DA40" + overLink,
		},
		{
			"SimBrief's own of other types", "BE36",
			airframes{{ID: "", Type: "C182"}, {ID: "", Type: "DA40"}},
			"type=BE36&reg=D-EXXE",
			"D-EXXE's type BE36 and registration, as your SimBrief plans of it were on SimBrief's" +
				" own airframes of other types, a C182 and a DA40" + mayLoad,
		},
		{
			"SimBrief's own of another type", "BE36",
			airframes{{ID: "", Type: "C182"}},
			"type=BE36&reg=D-EXXE",
			"D-EXXE's type BE36 and registration, as your SimBrief plan of it was on SimBrief's" +
				" own airframe of another type, a C182" + mayLoad,
		},
		{
			"SimBrief's type, one of it saved", "T182",
			airframes{{ID: "", Type: "C182"}, {ID: saved, Type: "C182"}},
			"type=C182",
			"SimBrief's type C182, as your latest SimBrief plan of D-EXXE was on SimBrief's own" +
				" airframe, without the registration, which would select your saved airframe of it," +
				" a C182" + overLink,
		},
		{
			"SimBrief's type, another saved", "T182",
			airframes{{ID: "", Type: "C182"}, {ID: saved, Type: "BE36"}},
			"type=C182",
			"SimBrief's type C182, as your latest SimBrief plan of D-EXXE was on SimBrief's own" +
				" airframe, without the registration, which would select your saved airframe of it," +
				" a BE36" + overLink,
		},
		{
			"an ID and type of more", "T182",
			airframes{{ID: saved + "&reg=X", Type: "B738&reg=X", ICAO: "C182"}},
			"type=T182&reg=D-EXXE", "D-EXXE's type T182 and registration" + mayLoad,
		},
		{
			"nothing known", "T182", nil,
			"type=T182&reg=D-EXXE", "D-EXXE's type T182 and registration" + mayLoad,
		},
	} {
		r.Aircraft.Type = tc.typ

		p, err := forms.Draft(&r, airports(), bonnCodes(len(r.Points)), now())
		if err != nil {
			t.Fatal(err)
		}

		p.SimBriefAirframes = tc.airframes

		want := forms.SimBriefURL + "?orig=EDDK&dest=EDDK&" + tc.aircraft + rest

		got, err := p.SimBrief()
		if err != nil || got != want {
			t.Errorf("%s:\n%s\nwant\n%s\n%v", tc.name, got, want, err)
		}

		if log := p.SimBriefAircraft(); log != tc.log {
			t.Errorf("%s: log %q, want %q", tc.name, log, tc.log)
		}
	}
}

// Where the SimBrief airframe the link names holds the crew in its empty
// weight, its passengers are those besides the pilot, who alone still
// goes as one; everyone aboard for any other, or without either weight.
func TestSimBriefPassengersBesidesCrew(t *testing.T) {
	t.Parallel()

	const saved = "123456_1582090020"

	aboard := func(kg ...float64) []route.Load {
		out := []route.Load{
			{Name: "Pilot"}, {Name: "Front passenger"}, {Name: "Rear left"}, {Name: "Rear right"},
		}
		for i := range kg {
			out[i].Amount = kg[i]
		}

		return out
	}
	three := aboard(80, 80, 80)
	crew := []forms.SimBriefAirframe{{ID: saved, Type: "C182", OEWKg: 950}}

	for _, tc := range []struct {
		name      string
		loads     []route.Load
		emptyKg   float64
		airframes []forms.SimBriefAirframe
		want      string
	}{
		{"three", three, 900, crew, "2"},
		{"SimBrief's own", three, 900, []forms.SimBriefAirframe{{Type: "C182", OEWKg: 950}}, "2"},
		{"the pilot alone", aboard(80), 900, crew, "1"},
		{"no one", aboard(), 900, crew, "0"},
		{"without a pilot", aboard(0, 80, 80), 900, crew, "2"},
		{"no crew in it", three, 901, crew, "3"},
		{"no weight of SimBrief's", three, 900, []forms.SimBriefAirframe{{ID: saved}}, "3"},
		{"no weight of SkyDemon's", three, 0, crew, "3"},
		{
			"another model's", three, 900,
			[]forms.SimBriefAirframe{{ID: saved, Type: "BE36", OEWKg: 1500}},
			"3",
		},
		{
			"the one named", three, 900,
			append([]forms.SimBriefAirframe{{ID: "123456_1", Type: "BE36", OEWKg: 900}}, crew...),
			"2",
		},
		{"none", three, 900, nil, "3"},
	} {
		r := parseFile(t, "Bonn-Hangelar round.flightplan")
		r.Aircraft.Registration, r.Aircraft.Type = "D-EXXX", "C182"
		r.Loads, r.Profile = tc.loads, &route.Profile{EmptyKg: tc.emptyKg}

		p, err := forms.Draft(&r, airports(), nil, now())
		if err != nil {
			t.Fatal(err)
		}

		p.SimBriefAirframes = tc.airframes

		got, err := p.SimBrief()
		if err != nil || !strings.Contains(got, "&pax="+tc.want+"&") {
			t.Errorf("%s: %s, want %s, %v", tc.name, got, tc.want, err)
		}
	}
}

// Without SkyDemon's registration, an airframe known isn't used: it is
// known only for one.
func TestSimBriefAirframeWithoutRegistration(t *testing.T) {
	t.Parallel()

	r := parseFile(t, "Padova - TrevisoS.Angelo.flightplan")
	r.Aircraft.Registration, r.Aircraft.Type = " - ", "c172"

	p, err := forms.Draft(&r, nil, nil, now())
	if err != nil {
		t.Fatal(err)
	}

	p.SimBriefAirframes = []forms.SimBriefAirframe{{ID: "123456_1582090020", Type: "C172"}}

	got, err := p.SimBrief()
	if err != nil || !strings.HasPrefix(got, forms.SimBriefURL+"?type=C172&pax=0&") {
		t.Errorf("SimBrief %s, %v", got, err)
	}

	if log := p.SimBriefAircraft(); log != "the type C172, without a registration" {
		t.Errorf("log %q", log)
	}

	r.Aircraft.Type = ""

	p, err = forms.Draft(&r, nil, nil, now())
	if err != nil {
		t.Fatal(err)
	}

	if log := p.SimBriefAircraft(); log != "no type and no registration" {
		t.Errorf("log %q", log)
	}

	r.Aircraft.Registration, r.Aircraft.Type = "I-ABCD", "DA 40"

	p, err = forms.Draft(&r, nil, nil, now())
	if err != nil {
		t.Fatal(err)
	}

	if log := p.SimBriefAircraft(); log != "I-ABCD's registration, without a type: "+
		"SimBrief may load your airframe's options over the link's" {
		t.Errorf("log %q", log)
	}
}

// What the plan doesn't know, or SimBrief wouldn't take, is left out:
// ZZZZ aerodromes and types, no callsign or one too long, no altitude
// (see TestSimBriefCoordinates).
// SimBrief still opens with the rest, for the pilot to fill in.
func TestSimBriefMissing(t *testing.T) {
	t.Parallel()

	r := parseFile(t, "Padova - TrevisoS.Angelo.flightplan")

	for _, tc := range []struct {
		name, registration, typ string
		airports                []position.Airport
		want                    string
	}{
		{
			name: "nothing known", registration: " - ", typ: "",
			want: "pax=0&fl=2000&flightrules=v&date=28NOV26&deph=12&depm=25&route=DCT",
		},
		{
			name: "no ICAO type", registration: "D-EABCDEF", typ: "DA 40",
			airports: []position.Airport{
				{Ident: "LIPU", Lat: 45.3958, Lon: 11.8478},
				{Ident: "LIPH", Lat: 45.6484, Lon: 12.1944},
			},
			want: "orig=LIPU&dest=LIPH&pax=0&fl=2000&flightrules=v&date=28NOV26&deph=12&depm=25&route=DCT",
		},
		{
			name: "type and callsign", registration: "I-ABCD", typ: "c172",
			want: "type=C172&reg=I-ABCD&callsign=IABCD&pax=0&fl=2000&flightrules=v&date=28NOV26&deph=12&depm=25&route=DCT",
		},
	} {
		r.Aircraft.Registration, r.Aircraft.Type = tc.registration, tc.typ

		p, err := forms.Draft(&r, tc.airports, nil, now())
		if err != nil {
			t.Fatal(err)
		}

		got, err := p.SimBrief()
		if err != nil || got != forms.SimBriefURL+"?"+tc.want {
			t.Errorf("%s: %s, %v", tc.name, got, err)
		}
	}

	// A plan without a departure time, IFR, at a flight level: in feet.
	p := forms.Plan{
		Departure: "EDDK", Destination: "EDDP", Type: "C172", LevelFt: 6500, FlightLevel: true,
		PreciseRoute: "DCT NVO",
	}

	q := simbrief(t, &p)
	if q.Get("fl") != "6500" || q.Get("flightrules") != "i" || q.Has("deph") ||
		q.Has("depm") || q.Has("date") || q.Get("route") != "NVO" || q.Has("callsign") {
		t.Errorf("query %v", q)
	}
}

// Only New needs a callsign; Draft makes the same plan without.
func TestDraft(t *testing.T) {
	t.Parallel()

	r := parseFile(t, "LeipzigHalle - Karlovy Vary.flightplan")

	p := newPlan(t, &r, airports(), now())

	d, err := forms.Draft(&r, airports(), nil, now())
	if err != nil || d.Message() != p.Message() {
		t.Errorf("draft %q, plan %q, %v", d.Message(), p.Message(), err)
	}

	r.Aircraft.Registration = ""

	d, err = forms.Draft(&r, airports(), nil, now())
	if err != nil || d.Callsign != "" || slices.ContainsFunc(d.Other, func(s string) bool {
		return strings.HasPrefix(s, "REG/")
	}) {
		t.Errorf("draft %+v, %v", d, err)
	}

	short := r
	short.Points = r.Points[:1]

	_, err = forms.Draft(&short, nil, nil, now())
	if err == nil {
		t.Error("a draft of one point")
	}
}

// Values with what a URL must escape are escaped, spaces as +: the route
// stays one parameter.
func TestSimBriefEscapes(t *testing.T) {
	t.Parallel()

	p := forms.Plan{Departure: "ED&K", Type: "A=B", PreciseRoute: "DCT A+B DCT C#D"}

	got, err := p.SimBrief()
	if err != nil || got != forms.SimBriefURL+
		"?orig=ED%26K&type=A%3DB&flightrules=i&route=A%2BB+DCT+C%23D" {
		t.Errorf("%s, %v", got, err)
	}

	q := simbrief(t, &p)
	if q.Get("route") != "A+B DCT C#D" || q.Get("orig") != "ED&K" {
		t.Errorf("query %v", q)
	}
}

// Coordinates to the second round, also up into the next minute and
// degree, and carry their hemisphere; the same point twice is left out
// as in VATSIM's route.
func TestSimBriefCoordinates(t *testing.T) {
	t.Parallel()

	r := parse(t, `<AircraftReference Registration="D-EXXX" />`,
		`<PrimaryRoute Start="S334649.50 W0701442.00" Rules="Ifr">`+
			`<RhumbLineRoute To="N505959.50 E0075959.60" />`+ // 59.5" up to the degree
			`<RhumbLineRoute To="N505959.70 E0075959.70" />`+ // the same second
			`<RhumbLineRoute To="S000029.40 W0000030.60" />`+
			`<RhumbLineRoute To="S123059.49 W1795959.51" />`+
			`<RhumbLineRoute To="N000000.00 E0000000.00" /></PrimaryRoute>`)
	p := newPlan(t, &r, nil, now())

	want := "DCT 510000N0080000E DCT 000029S0000031W DCT 123059S1800000W"
	if p.PreciseRoute != want ||
		p.Route != "DCT 5100N00800E DCT 0000N00001W DCT 1231S18000W" {
		t.Errorf("route %q, precise %q", p.Route, p.PreciseRoute)
	}

	q := simbrief(t, &p)
	if q.Get("route") != strings.TrimPrefix(want, "DCT ") || q.Get("flightrules") != "i" ||
		q.Has("orig") || q.Has("dest") || q.Has("fl") {
		t.Errorf("query %v", q)
	}
}

// shared are the values VATSIM's form and SimBrief's page both get, as
// each URL gives them: VATSIM's from raw's message, its altitude and its
// route, the route's coordinates to the minute.
type shared struct {
	dep, dest, typ, callsign, rules, date, off string
	altitudeFt                                 int
	route                                      []string
}

// vatsimShared are the shared values of VATSIM's form's URL.
func vatsimShared(t *testing.T, p *forms.Plan) shared {
	t.Helper()

	form := query(t, p)

	// (FPL-DEXXE-VG, -DA40/L-..., -EDDK1225, -N0108A023 DCT ...,
	// -EDDK0057, -...).
	lines := strings.Split(strings.TrimPrefix(form.Get("raw"), "(FPL-"), "\n-")
	if len(lines) != 6 {
		t.Fatalf("raw %q", form.Get("raw"))
	}

	callsign, flight, _ := strings.Cut(lines[0], "-")
	typ, _, _ := strings.Cut(lines[1], "/")
	level := strings.Fields(lines[3])[0][len("N0000"):]

	alt, err := strconv.Atoi(form.Get("altitude"))
	if err != nil {
		t.Fatal(err)
	}

	if typ != form.Get("aircraft") {
		t.Errorf("item 9's type %s, aircraft %s", typ, form.Get("aircraft"))
	}

	// Item 15's level is the same altitude, in hundreds of feet.
	if want := fmt.Sprintf("%03d", alt/100); level != "VFR" && level[1:] != want {
		t.Errorf("item 15's level %s, altitude %d", level, alt)
	}

	// Item 18's DOF/, as SimBrief writes dates: 261128 is 28NOV26.
	_, dof, _ := strings.Cut(lines[5], "DOF/")

	date, err := time.Parse("060102", dof[:len("060102")])
	if err != nil {
		t.Fatal(err)
	}

	return shared{
		dep: lines[2][:4], dest: lines[4][:4], typ: typ, callsign: callsign,
		rules: flight[:1], date: strings.ToUpper(date.Format("02Jan06")), off: lines[2][4:],
		altitudeFt: alt,
		route:      strings.Fields(strings.TrimPrefix(form.Get("route"), "DCT ")),
	}
}

// simbriefShared are the shared values of SimBrief's page's URL, its
// route's coordinates rounded to the minute.
func simbriefShared(t *testing.T, p *forms.Plan) shared {
	t.Helper()

	form := simbrief(t, p)

	alt, err := strconv.Atoi(form.Get("fl"))
	if err != nil {
		t.Fatal(err)
	}

	points := strings.Fields(form.Get("route"))
	for i, w := range points {
		points[i] = toMinutes(t, w)
	}

	return shared{
		dep: form.Get("orig"), dest: form.Get("dest"), typ: form.Get("type"),
		callsign: form.Get("callsign"), rules: strings.ToUpper(form.Get("flightrules")),
		date: form.Get("date"), off: form.Get("deph") + form.Get("depm"), altitudeFt: alt,
		route: points,
	}
}

// toMinutes is coordinates to the second, 503338N0071029E, to the minute,
// 5034N00710E, of N or E where they round to zero; anything else, e.g. a
// code, as it is.
func toMinutes(t *testing.T, w string) string {
	t.Helper()

	if len(w) != len("503338N0071029E") || !strings.ContainsAny(w[6:7], "NS") {
		return w
	}

	angle := func(digits string, degWidth int, hemi, pos string) string {
		n, err := strconv.Atoi(digits)
		if err != nil {
			t.Fatal(err)
		}

		minutes := int(math.Round(float64(n/10000*3600+n/100%100*60+n%100) / 60))
		if minutes == 0 {
			hemi = pos
		}

		return fmt.Sprintf("%0*d%02d%s", degWidth, minutes/60, minutes%60, hemi)
	}

	return angle(w[:6], 2, w[6:7], "N") + angle(w[7:14], 3, w[14:], "E")
}

// VATSIM's form and SimBrief's page get the same plan: the aerodromes,
// type, callsign, rules, off-block date and time, cruising altitude and
// route, of a VFR round and an IFR flight at a flight level,
// off blocks past midnight UTC.
func TestSimBriefAgrees(t *testing.T) {
	t.Parallel()

	bonn := parseFile(t, "Bonn-Hangelar round.flightplan")
	bonn.Aircraft.Type, bonn.Aircraft.Registration, bonn.LevelFt = "DA40", "D-EXXE", 2300

	ifr := parse(t, `<Aircraft Registration="D-EABC" Type="C172" MaximumWeight="1100" />`,
		`<PrimaryRoute Start="N450000.00 E0110000.00" StartType="Aerodrome" Level="FL65"`+
			` Rules="Ifr"><RhumbLineRoute To="N452030.40 E0111015.60" />`+
			`<RhumbLineRoute To="N454512.00 W0000020.00" />`+
			`<RhumbLineRoute To="N460000.00 E0110000.00" ToType="Aerodrome" /></PrimaryRoute>`)

	for _, tc := range []struct {
		name     string
		r        *flightplan.Route
		airports []position.Airport
		codes    []string
		at       time.Time
		want     shared
	}{
		{
			name: "VFR", r: &bonn, airports: airports(), codes: bonnCodes(len(bonn.Points)),
			at: now(),
			want: shared{
				dep: "EDDK", dest: "EDDK", typ: "DA40", callsign: "DEXXE", rules: "V",
				date: "28NOV26", off: "1225", altitudeFt: 2300,
				route: strings.Fields("EDKB DCT 5034N00710E DCT 5037N00645E DCT 5041N00636E" +
					" DCT 5042N00625E DCT NVO"),
			},
		},
		{
			name: "IFR at a flight level", r: &ifr,
			airports: []position.Airport{
				{Ident: "LIPA", Lat: 45, Lon: 11}, {Ident: "LIPB", Lat: 46, Lon: 11},
			},
			at: time.Date(2026, 12, 31, 23, 50, 0, 0, time.UTC),
			want: shared{
				dep: "LIPA", dest: "LIPB", typ: "C172", callsign: "DEABC", rules: "I",
				date: "01JAN27", off: "0005", altitudeFt: 6500,
				route: strings.Fields("4521N01110E DCT 4545N00000E"),
			},
		},
	} {
		p, err := forms.New(tc.r, tc.airports, tc.codes, tc.at)
		if err != nil {
			t.Fatal(err)
		}

		v, b := vatsimShared(t, &p), simbriefShared(t, &p)
		if fmt.Sprint(v) != fmt.Sprint(tc.want) || fmt.Sprint(b) != fmt.Sprint(tc.want) {
			t.Errorf("%s:\nVATSIM   %+v\nSimBrief %+v\nwant     %+v", tc.name, v, b, tc.want)
		}
	}
}

// The date is the off-block time's in UTC, its month in English capitals,
// also past midnight UTC, where the local date is still the day before.
func TestSimBriefDate(t *testing.T) {
	t.Parallel()

	r := parseFile(t, "Padova - TrevisoS.Angelo.flightplan")

	months := strings.Fields("JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC")
	for i, month := range months {
		at := time.Date(2026, time.Month(i+1), 5, 10, 0, 0, 0, time.UTC)

		p := newPlan(t, &r, nil, at)
		if q := simbrief(t, &p); q.Get("date") != "05"+month+"26" {
			t.Errorf("%s: date %q", month, q.Get("date"))
		}
	}

	for _, tc := range []struct {
		now              time.Time
		date, deph, depm string
	}{
		{time.Date(2026, 12, 31, 23, 50, 0, 0, time.UTC), "01JAN27", "00", "05"},
		{time.Date(2026, 11, 29, 0, 30, 0, 0, time.FixedZone("CET", 3600)), "28NOV26", "23", "45"},
		{time.Date(2026, 2, 28, 23, 45, 1, 0, time.UTC), "01MAR26", "00", "05"},
	} {
		p := newPlan(t, &r, nil, tc.now)

		q := simbrief(t, &p)
		if q.Get("date") != tc.date || q.Get("deph") != tc.deph || q.Get("depm") != tc.depm ||
			!slices.Contains(p.Other, "DOF/"+p.OffBlock.Format("060102")) {
			t.Errorf("%v: %v", tc.now, q)
		}
	}
}

// A route of SkyDemon's IFR+VFR rules, Mixed, as the SimBrief import
// saves an IFR plan, is IFR for both forms, as Ifr is; Vfr is VFR.
func TestMixedRulesAreIFR(t *testing.T) {
	t.Parallel()

	for rules, want := range map[string]string{"Mixed": "i", "Ifr": "i", "Vfr": "v"} {
		r := parse(t, `<AircraftReference Registration="D-EXXX" />`,
			`<PrimaryRoute Start="N450000.00 E0110000.00" Level="5000" Rules="`+rules+`">`+
				`<RhumbLineRoute To="N460000.00 E0110000.00" /></PrimaryRoute>`)
		p := newPlan(t, &r, nil, now())

		if q := simbrief(t, &p); q.Get("flightrules") != want || p.VFR != (want == "v") {
			t.Errorf("%s: SimBrief's %q, VATSIM's VFR %v", rules, q.Get("flightrules"), p.VFR)
		}
	}
}

// SimBrief gets SkyDemon's registration, as it has it, in capitals, if it
// is one: letters and digits, of a flight plan's 7 at most, with at most
// two dashes between them; and those the route's weight and balance
// seats, the pilot among them, the pilot alone too, but not without
// seats: without the pilot, those besides.
func TestSimBriefRegistrationPassengers(t *testing.T) {
	t.Parallel()

	r := parseFile(t, "Bonn-Hangelar round.flightplan")
	r.Aircraft.Type = "DA40"

	for _, tc := range []struct {
		name, registration string
		loads              []route.Load
		reg, pax           string
	}{
		{"solo", "D-EXXE", r.Loads, "D-EXXE", "1"},
		{"lower case, spaces", " n123ab ", nil, "N123AB", ""},
		{"no seats", "D-EXXE", []route.Load{{Name: "Main", Fuel: true, Amount: 70}}, "D-EXXE", ""},
		{"two passengers", "G-ABCD", []route.Load{
			{Name: "Main Fuel Tank", Fuel: true, Amount: 74},
			{Name: "Pilot", Amount: 80},
			{Name: "Front Passenger", Amount: 70},
			{Name: "Rear seats", Amount: 75},
			{Name: "Baggage", Amount: 20},
		}, "G-ABCD", "3"},
		{"no one in the pilot's seat", "G-ABCD", []route.Load{
			{Name: "Pilot"}, {Name: "Front Passenger", Amount: 70},
		}, "G-ABCD", "1"},
		{"seven letters and digits", "D-EABCDE", nil, "D-EABCDE", ""},
		{"eight", "D-EABCDEF", nil, "", ""},
		{"a dash first", "-DEXXX", nil, "", ""},
		{"a dash last", "DEXXX-", nil, "", ""},
		{"two dashes", "AB-CD-EF", nil, "AB-CD-EF", ""},
		{"three dashes", "AB-CD-EF-G", nil, "", ""},
		{"dashes in a row", "A-------B", nil, "", ""},
		{"two in a row", "D--EXXX", nil, "", ""},
		{"other letters", "D-ÄBC", nil, "", ""},
		{"a space within", "D EXXX", nil, "", ""},
		{"a query", "D-E&X=Y", nil, "", ""},
		{"none", "", nil, "", ""},
	} {
		r.Aircraft.Registration, r.Loads = tc.registration, tc.loads

		p, err := forms.Draft(&r, airports(), bonnCodes(len(r.Points)), now())
		if err != nil {
			t.Fatal(err)
		}

		q := simbrief(t, &p)
		if q.Get("reg") != tc.reg || q.Has("reg") != (tc.reg != "") ||
			q.Get("pax") != tc.pax || q.Has("pax") != (tc.pax != "") {
			t.Errorf("%s: %v", tc.name, q)
		}
	}
}
