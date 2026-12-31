package webplan

import (
	"net/url"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// exampleAirports reads the example's airports in p.
func exampleAirports(t *testing.T, p *Planner) {
	t.Helper()

	b, err := os.ReadFile(exampleDir + "airports.txt")
	if err != nil {
		t.Fatal(err)
	}

	_, err = p.airports(None{}, b)
	if err != nil {
		t.Fatal(err)
	}
}

// SimBrief's page gets the flight as picked, with the codes known by then, in
// SimBrief's units, and the pilot is told what isn't in the link.
func TestSimBriefLink(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		why  string
		open func(p *Planner)
		// flight is which of p's, and picks what is picked of it.
		flight int
		picks  func(p *Planner) Picks
		query  string
		left   []LeftOut
	}{
		{
			why: "no airports yet",
			query: "type=DA40 reg=D-EXXX callsign=DEXXX pax=2 units=KGS " +
				"minfob=0.057 minfob_units=wgt cargo=0.012 fl=4500 flightrules=v date=20JUN26 deph=14 depm=00 " +
				"route=504149N0071833E DCT 502703N0074818E DCT 500317N0083236E",
			left: []LeftOut{LeftPower, LeftAirfields},
		},
		{
			why: "with them",
			query: "orig=EDKB dest=EDFE type=DA40 reg=D-EXXX callsign=DEXXX pax=2 units=KGS " +
				"minfob=0.057 minfob_units=wgt cargo=0.012 fl=4500 flightrules=v date=20JUN26 deph=14 depm=00 " +
				"route=504149N0071833E DCT 502703N0074818E DCT 500317N0083236E",
			open: func(p *Planner) { exampleAirports(t, p) },
			left: []LeftOut{LeftPower},
		},
		{
			why: "picked otherwise",
			query: "orig=EDKB dest=EDFE type=C172 reg=D-EYYY callsign=DEYYY pax=2 units=KGS " +
				"minfob=0.079 minfob_units=wgt cargo=0.012 fl=6500 flightrules=v date=20JUN26 deph=14 depm=00 " +
				"route=504149N0071833E DCT 502703N0074818E DCT 500317N0083236E",
			open: func(p *Planner) { exampleAirports(t, p) },
			picks: func(p *Planner) Picks {
				return Picks{Altitude: "6500", Aircraft: craftNamed(t, p, "D-EYYY").Head.ID}
			},
			left: []LeftOut{LeftPower},
		},
		{
			// The fuel of an aircraft that measures it by mass is kg already:
			// 112.5 less the unusable 2.5.
			why: "picked otherwise, by mass",
			query: "orig=EDKB dest=EDFE type=C172 reg=D-EZZZ callsign=DEZZZ pax=2 units=KGS " +
				"minfob=0.110 minfob_units=wgt cargo=0.012 fl=4500 flightrules=v date=20JUN26 deph=14 depm=00 " +
				"route=504149N0071833E DCT 502703N0074818E DCT 500317N0083236E",
			open: func(p *Planner) {
				exampleAirports(t, p)
				testOpen(t, p, "mass.aircraft", exampleText(t, exampleC172, "D-EYYY", "D-EZZZ",
					`FuelMeasurementType="Volume"`, `FuelMeasurementType="Mass"`))
			},
			picks: func(p *Planner) Picks {
				return Picks{Aircraft: craftNamed(t, p, "D-EZZZ").Head.ID}
			},
			left: []LeftOut{LeftPower},
		},
		{
			// It is pounds that SimBrief gets where SkyDemon shows them.
			why: "picked otherwise, by mass in pounds",
			query: "orig=EDKB dest=EDFE type=C172 reg=D-EZZZ callsign=DEZZZ pax=2 units=LBS " +
				"minfob=0.243 minfob_units=wgt cargo=0.026 fl=4500 flightrules=v date=20JUN26 deph=14 depm=00 " +
				"route=504149N0071833E DCT 502703N0074818E DCT 500317N0083236E",
			open: func(p *Planner) {
				exampleAirports(t, p)
				testOpen(t, p, "mass.aircraft", exampleText(t, exampleC172, append(inPounds(),
					"D-EYYY", "D-EZZZ")...))
			},
			picks: func(p *Planner) Picks {
				return Picks{Aircraft: craftNamed(t, p, "D-EZZZ").Head.ID}
			},
			left: []LeftOut{LeftPower},
		},
		{
			// One passenger less, as the airframe's empty weight has the
			// pilot, and pounds and the name of SGB, as that plan has them.
			why: "the pilot's airframe, in pounds",
			query: "orig=EDKB dest=EDFE type=123456_1582090020 callsign=DEXXX pax=1 units=LBS " +
				"minfob=0.126 minfob_units=wgt cargo=0.026 fl=4500 flightrules=v date=20JUN26 deph=14 depm=00 " +
				"route=504149N0071833E DCT SGB DCT 500317N0083236E",
			open: func(p *Planner) {
				exampleAirports(t, p)
				openAnswer(t, p, `"kgs"`, `"lbs"`, `"905"`, `"1995"`)
			},
			left: []LeftOut{LeftPower},
		},
		{
			// SkyDemon's usual fuel and loads, as counted here.
			why: "a route without fuel and loads",
			open: func(p *Planner) {
				exampleAirports(t, p)

				p.files = nil

				b, err := os.ReadFile(exampleDir + exampleFile)
				if err != nil {
					t.Fatal(err)
				}

				testOpen(t, p, exampleFile, regexp.MustCompile(
					`(?s)<WeightBalance>.*?</WeightBalance>`).ReplaceAll(b, nil))
			},
			query: "orig=EDKB dest=EDFE type=DA40 reg=D-EXXX callsign=DEXXX pax=1 units=KGS " +
				"minfob=0.119 minfob_units=wgt cargo=0.005 fl=4500 flightrules=v date=20JUN26 " +
				"deph=14 depm=00 route=504149N0071833E DCT 502703N0074818E DCT 500317N0083236E",
			left: []LeftOut{LeftPower},
		},
		{
			// As many as SimBrief planned with, also where the aircraft has
			// places for fewer.
			why: "a SimBrief plan for more than the aircraft seats",
			open: func(p *Planner) {
				openAnswer(t, p, `"pax_count": "1"`, `"pax_count": "7"`,
					`"payload": "90"`, `"payload": "570"`)
			},
			flight: 1,
			query: "orig=EDKB dest=EDFE altn=EDFM type=123456_1582090020 callsign=DEXXX pax=7 " +
				"units=KGS minfob=0.060 minfob_units=wgt cargo=0.010 fl=4500 flightrules=v " +
				"date=20JUN26 deph=14 depm=00 route=SGB",
			left: []LeftOut{LeftPower},
		},
		{
			// SkyDemon's usual loads, as counted here.
			why:    "a SimBrief plan whose payload doesn't add up",
			open:   func(p *Planner) { openAnswer(t, p, `"payload": "90"`, `"payload": "900"`) },
			flight: 1,
			query: "orig=EDKB dest=EDFE altn=EDFM type=123456_1582090020 callsign=DEXXX pax=1 " +
				"units=KGS minfob=0.060 minfob_units=wgt cargo=0.005 fl=4500 flightrules=v " +
				"date=20JUN26 deph=14 depm=00 route=SGB",
			left: []LeftOut{LeftPower},
		},
		{
			// Its own codes, without any airports, and its own aircraft,
			// which none here is.
			why: "a SimBrief plan",
			query: "orig=EDKB dest=EDFE altn=EDFM type=SR22 reg=DEZZZ callsign=DEZZZ pax=1 units=KGS " +
				"minfob=0.060 minfob_units=wgt cargo=0.010 fl=4500 flightrules=v date=20JUN26 deph=14 depm=00 " +
				"route=SGB",
			open: func(p *Planner) {
				openAnswer(t, p, "DEXXX", "DEZZZ", "DA40", "SR22", "123456_1582090020", "")
			},
			flight: 1,
		},
		{
			// That aircraft with its usual fuel, not the plan's.
			why: "a SimBrief plan in another aircraft",
			query: "orig=EDKB dest=EDFE altn=EDFM type=C172 reg=D-EYYY callsign=DEYYY pax=1 " +
				"units=KGS minfob=0.079 minfob_units=wgt cargo=0.010 fl=4500 flightrules=v " +
				"date=20JUN26 deph=14 depm=00 route=SGB",
			open: func(p *Planner) { openAnswer(t, p) },
			picks: func(p *Planner) Picks {
				return Picks{Aircraft: craftNamed(t, p, "D-EYYY").Head.ID}
			},
			flight: 1,
			left:   []LeftOut{LeftPower},
		},
		{
			why: "a SimBrief plan that names no aircraft",
			query: "orig=EDKB dest=EDFE altn=EDFM pax=1 units=KGS " +
				"minfob=0.060 minfob_units=wgt cargo=0.010 fl=4500 flightrules=v date=20JUN26 deph=14 depm=00 " +
				"route=SGB",
			open: func(p *Planner) {
				openAnswer(t, p, `"DEXXX"`, "{}", `"DA40"`, "{}", "123456_1582090020", "")
			},
			flight: 1,
			left:   []LeftOut{LeftAircraft},
		},
	} {
		t.Run(tc.why, func(t *testing.T) {
			t.Parallel()

			p := New("v0.9.0")
			exampleOpen(t, p, exampleC172, exampleDA40, exampleFile)

			if tc.open != nil {
				tc.open(p)
			}

			picks := Picks{}
			if tc.picks != nil {
				picks = tc.picks(p)
			}

			got, err := p.simbriefLink(SimBriefLinkArg{
				Flight: p.flights[tc.flight].Head.ID, Picks: picks, Now: exampleNow().UnixMilli(),
			})
			if err != nil {
				t.Fatal(err)
			}

			if !slices.Equal(got.Left, tc.left) {
				t.Errorf("without %v, want %v", got.Left, tc.left)
			}

			checkQuery(t, got.URL, tc.query)
		})
	}

	_, err := New("").simbriefLink(SimBriefLinkArg{Flight: "a", Picks: Picks{}, Now: 0})
	if err == nil || problemOf(err).Code != ProblemGone {
		t.Errorf("no such flight: %v", err)
	}
}

// exampleText is an example's file, each old text of with replaced by its
// new one.
func exampleText(t *testing.T, name string, with ...string) []byte {
	t.Helper()

	b, err := os.ReadFile(exampleDir + name)
	if err != nil {
		t.Fatal(err)
	}

	return []byte(strings.NewReplacer(with...).Replace(string(b)))
}

// The page tells what the link has: the altitude, whether the route has more
// than it, and when it departs, as planned or later, where that is past.
func TestSimBriefLinkFigures(t *testing.T) {
	t.Parallel()

	p := examplePlanner(t)
	f := p.flights[0]
	planned := exampleNow().Add(time.Hour)

	for name, tc := range map[string]struct {
		picks     Picks
		now       time.Time
		level     string
		steps     bool
		asPlanned bool
	}{
		"as planned": {Picks{}, exampleNow(), "4,500 ft", false, true},
		"another altitude": {
			Picks{Altitude: "6500"}, exampleNow(), "6,500 ft", false, true,
		},
		"steps": {Picks{Route: f.Routes[2].Head.ID}, exampleNow(), "5,500 ft", true, true},
		"steps and an altitude": {
			Picks{Route: f.Routes[2].Head.ID, Altitude: "6500"},
			exampleNow(), "7,500 ft", true, true,
		},
		"a day later": {Picks{}, exampleNow().Add(24 * time.Hour), "4,500 ft", false, false},
	} {
		got, err := p.simbriefLink(SimBriefLinkArg{
			Flight: f.Head.ID, Picks: tc.picks, Now: tc.now.UnixMilli(),
		})
		if err != nil || got.Departure == nil {
			t.Fatalf("%s: %+v, %v", name, got, err)
		}

		departs := time.UnixMilli(*got.Departure).UTC()
		if got.Level != tc.level || got.Steps != tc.steps || got.Planned != tc.asPlanned ||
			departs.Equal(planned) != tc.asPlanned || departs.Before(tc.now) ||
			!strings.Contains(got.URL, departs.Format("&deph=15&depm=04")) {
			t.Errorf("%s: %+v, departs %v", name, got, departs)
		}
	}
}

// A route that begins and ends beside an airfield, at a position, is one from
// and to it: it is called so, its first and last point are, and SimBrief gets
// it so.
func TestEndsBesideAirfields(t *testing.T) {
	t.Parallel()

	for _, typ := range []string{"Unknown", "Town", "RadioAid"} {
		p := openedPlanner(t, opening{Name: exampleFile, With: []string{
			`StartType="Aerodrome"`, `StartType="` + typ + `"`,
			`Start="N504607.55`, `Start="N504650.00`,
			`ToType="Aerodrome"`, `ToType="` + typ + `"`,
		}})
		if h := p.flights[0].Head; h.Title != "EDKB-EDFE" {
			t.Errorf("%s: %+v", typ, h)
		}

		points := planOf(t, p, 0, Picks{}).Points
		start, end := points[0], points[len(points)-1]

		if start.ID != "EDKB" || !start.Coded || end.ID != "EDFE" || !end.Coded {
			t.Errorf("%s: from %+v to %+v", typ, start, end)
		}

		got, err := p.simbriefLink(SimBriefLinkArg{
			Flight: p.flights[0].Head.ID, Picks: Picks{}, Now: exampleNow().UnixMilli(),
		})
		if err != nil || !strings.Contains(got.URL, "orig=EDKB&dest=EDFE&") ||
			!slices.Equal(got.Left, []LeftOut{LeftPower}) {
			t.Errorf("%s: %+v, %v", typ, got, err)
		}
	}
}

// checkQuery checks that link opens SimBrief's page with the parameters want,
// all of them, one a line.
func checkQuery(t *testing.T, link, want string) {
	t.Helper()

	u, err := url.Parse(link)
	if err != nil || u.Scheme != "https" || u.Host != "dispatch.simbrief.com" {
		t.Fatalf("%s: %v", link, err)
	}

	var got []string

	for one := range strings.SplitSeq(u.RawQuery, "&") {
		text, err := url.QueryUnescape(one)
		if err != nil {
			t.Fatal(err)
		}

		got = append(got, text)
	}

	if text := strings.Join(got, " "); text != want {
		t.Errorf("sent\n%s\nwant\n%s", text, want)
	}
}

// SimBrief's page is given ICAO codes only: an airfield of another one, e.g.
// a glider site's, is none it knows. A radio aid of the places read alone may
// be none either: the example's are made up.
func TestSimBriefCodes(t *testing.T) {
	t.Parallel()

	p := New("dev")

	_, err := p.airports(None{}, []byte("airports\t2026-12-24\n"+
		"A\tEDAA\tAlpha\t40\t9\t\nA\tDE-0042\tBravo\t41\t9\t\nV\tCOL\tCola\t42\t9\t\n"+
		"V\tDEL\tDelta\t43\t9\t\n"))
	if err != nil {
		t.Fatal(err)
	}

	p.known.add(NamedPoint{Lat: 42, Lon: 9, Ident: "COL", Kind: PointRadioAid, From: NameFPL})

	for _, tc := range []struct {
		want  string
		point flightplan.Point
	}{
		{"EDAA", flightplan.Point{Lat: 40, Lon: 9, Aerodrome: true, Type: route.TypeAerodrome}},
		{"", flightplan.Point{Lat: 41, Lon: 9, Aerodrome: true, Type: route.TypeAerodrome}},
		{"COL", flightplan.Point{Lat: 42, Lon: 9, Type: route.TypeRadioAid}},
		{"", flightplan.Point{Lat: 43, Lon: 9, Type: route.TypeRadioAid}},
	} {
		if got := p.codeOf(&tc.point, tc.point.Aerodrome); got != tc.want {
			t.Errorf("%v: %q, want %q", tc.point.Lat, got, tc.want)
		}
	}
}

// An airfield flown over goes by its position, as SimBrief may not have it,
// but the departure's or the destination's own, passed over, by its code.
func TestSimBriefAirfieldsOnTheWay(t *testing.T) {
	t.Parallel()

	p := New("dev")

	_, err := p.airports(None{}, []byte("airports\t2026-12-24\n"+
		"A\tEDAA\tAlpha\t40\t9\t\nA\tEDBB\tBravo\t41\t9\t\nA\tEDCC\tCharlie\t42\t9\t\n"))
	if err != nil {
		t.Fatal(err)
	}

	r := &flightplan.Route{}
	for _, lat := range []float64{40, 41, 42, 40, 41, 42} {
		r.Points = append(r.Points, flightplan.Point{
			Lat: lat, Lon: 9, Aerodrome: true, Type: route.TypeAerodrome,
		})
	}

	r.Alternates = []flightplan.Point{r.Points[1]}

	got := strings.Join(p.codesOf(&planned{File: &opened{}, Route: r}, r), " ")
	if want := "EDAA  EDCC EDAA  EDCC EDBB"; got != want {
		t.Errorf("%q, want %q", got, want)
	}
}

// A link that would be too long for SimBrief's page leaves out the weights
// first, then the alternate too, and says so; then there is none.
func TestSimBriefLinkLong(t *testing.T) {
	t.Parallel()

	p := New("v0.9.0")
	exampleOpen(t, p, exampleFile)

	picked, err := p.pickOf(p.flights[0].Head.ID, Picks{}, nil)
	if err != nil {
		t.Fatal(err)
	}

	r := *picked.Route.Route
	start, end := r.Points[0], r.Points[len(r.Points)-1]

	// Radio aids of short codes, one after the other.
	aids := [2]flightplan.Point{start, start}
	p.places = &places{All: nil}

	for i, code := range []string{"AAA", "BBB"} {
		aids[i].Lat, aids[i].Aerodrome, aids[i].Type = 50+float64(i)/10, false, route.TypeRadioAid
		p.places.All = append(p.places.All, place{
			Kind: PointRadioAid, Code: code, Lat: aids[i].Lat, Lon: aids[i].Lon,
		})
		p.known.add(NamedPoint{
			Lat: rounded(aids[i].Lat), Lon: rounded(aids[i].Lon), Ident: code, Kind: PointRadioAid,
			From: NameFPL,
		})
	}

	p.places.All = append(p.places.All, place{
		Kind: PointAerodrome, Code: "EDXA", Lat: start.Lat, Lon: start.Lon,
	})
	r.Alternates = []flightplan.Point{start}
	r.Points = []flightplan.Point{start, end}

	planned := *picked.Route
	planned.Route, picked.Route = &r, &planned

	var steps [][]LeftOut

	for err == nil {
		// Not among the points already in the route.
		at := len(r.Points) - 1
		r.Points = slices.Insert(r.Points, at, aids[at%2])

		var got SimBriefLink

		got, err = p.linkOf(picked, exampleNow())
		if err == nil && (len(steps) == 0 || !slices.Equal(steps[len(steps)-1], got.Left)) {
			steps = append(steps, got.Left)
		}
	}

	want := [][]LeftOut{
		{LeftPower, LeftAirfields},
		{LeftPower, LeftWeights, LeftAirfields},
		{LeftPower, LeftWeights, LeftAirfields, LeftAlternate},
	}
	if !slices.EqualFunc(steps, want, slices.Equal[[]LeftOut]) ||
		problemOf(err).Code != ProblemLinkTooLong {
		t.Errorf("%v, then %v, want %v", steps, err, want)
	}
}
