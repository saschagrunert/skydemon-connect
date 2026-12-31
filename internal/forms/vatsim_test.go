package forms_test

import (
	"errors"
	"net/url"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/position"
)

// now is when the tests file: off blocks at 12:25 UTC.
func now() time.Time { return time.Date(2026, 11, 28, 13, 7, 30, 0, time.FixedZone("CET", 3600)) }

// airports are the sim's, near the fixtures' aerodromes: Bonn-Hangelar
// round starts and ends at Cologne/Bonn.
func airports() []position.Airport {
	return []position.Airport{
		{Ident: "EDDP", Lat: 51.4239, Lon: 12.2364},
		{Ident: "LKKV", Lat: 50.2030, Lon: 12.9150},
		{Ident: "EDDK", Lat: 50.8659, Lon: 7.1427},
	}
}

func parseFile(t *testing.T, name string) flightplan.Route {
	t.Helper()

	f, err := os.Open("../flightplan/testdata/" + name)
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = f.Close() }()

	r, _, err := flightplan.ParseRoutes(f, nil)
	if err != nil {
		t.Fatal(err)
	}

	return r[0]
}

func parse(t *testing.T, aircraft, route string) flightplan.Route {
	t.Helper()

	doc := `<DivelementsFlightPlanner>` + aircraft + route + `</DivelementsFlightPlanner>`

	r, _, err := flightplan.ParseRoutes(strings.NewReader(doc), nil)
	if err != nil {
		t.Fatal(err)
	}

	return r[0]
}

func newPlan(t *testing.T, r *flightplan.Route, a []position.Airport, at time.Time) forms.Plan {
	t.Helper()

	p, err := forms.New(r, a, nil, at)
	if err != nil {
		t.Fatal(err)
	}

	return p
}

// query is the form's fields as the URL fills them in.
func query(t *testing.T, p *forms.Plan) url.Values {
	t.Helper()

	s, err := p.URL()
	if err != nil {
		t.Fatal(err)
	}

	u, err := url.Parse(s)
	if err != nil {
		t.Fatal(err)
	}

	raw, rest, _ := strings.Cut(u.RawQuery, "&raw=")
	_, routeRest, found := strings.Cut(rest, "&route=")

	if u.Scheme+"://"+u.Host+u.Path != forms.FormURL || strings.Contains(u.RawQuery, "%20") ||
		raw == u.RawQuery || !found || strings.Contains(routeRest, "&") {
		t.Errorf("URL %s: raw and route not last", u)
	}

	return u.Query()
}

// form is a plan's query without raw: every field, empty but for those of
// the name and value pairs.
func form(pairs ...string) url.Values {
	v := url.Values{}
	for _, field := range []string{
		"aircraft", "wake_category", "equipment", "transponder", "altitude", "speed",
		"enroute_time", "fuel_time", "alternate", "rmk", "pbn", "nav", "com", "code", "route",
	} {
		v.Set(field, "")
	}

	for i := 0; i+1 < len(pairs); i += 2 {
		v.Set(pairs[i], pairs[i+1])
	}

	return v
}

func TestFixtures(t *testing.T) {
	t.Parallel()

	da40 := []string{
		"aircraft", "DA40", "wake_category", "L", "equipment", "SDGLOVY", "transponder", "S",
	}
	kvRoute := "DCT 5122N01156E DCT 5059N01230E DCT 5045N01250E DCT 5039N01308E"
	bonn := "DCT 5046N00710E DCT 5034N00710E DCT 5037N00645E DCT 5041N00636E" +
		" DCT 5042N00625E DCT 5049N00638E"

	for _, tc := range []struct {
		file     string
		airports []position.Airport
		eet      time.Duration
		fpl      string
		query    url.Values
	}{
		{
			// The aircraft written into the route: everything but the
			// alternate. 140 L after the taxi fuel at 13.8 L/h.
			file:     "LeipzigHalle - Karlovy Vary.flightplan",
			airports: airports(),
			eet:      57 * time.Minute,
			fpl: "(FPL-DEXXX-VG\n-DA40/L-SDGLOVY/S\n-EDDP1225\n-N0108VFR " + kvRoute + "\n" +
				"-LKKV0057\n-DOF/261128 REG/DEXXX)",
			query: form(append(da40, "fuel_time", "0943", "enroute_time", "0057",
				"altitude", "2000", "speed", "108", "route", kvRoute)...),
		},
		{
			// Before the sim's airports came: positions only, also in the
			// remarks, as the form has no DEP/ and DEST/.
			file:     "LeipzigHalle - Karlovy Vary.flightplan",
			airports: nil,
			eet:      57 * time.Minute,
			fpl: "(FPL-DEXXX-VG\n-DA40/L-SDGLOVY/S\n-ZZZZ1225\n-N0108VFR " + kvRoute + "\n" +
				"-ZZZZ0057\n-DEP/5125N01214E DEST/5012N01255E DOF/261128 REG/DEXXX)",
			query: form(append(da40, "fuel_time", "0943", "enroute_time", "0057",
				"altitude", "2000", "speed", "108", "route", kvRoute,
				"rmk", "DEP 5125N01214E DEST 5012N01255E")...),
		},
		{
			// The aircraft only referred to: no type, equipment, speed or
			// times, placeholders in raw that the empty fields clear in the
			// form. A round trip, climbing to 2300.
			file:     "Bonn-Hangelar round.flightplan",
			airports: airports(),
			fpl: "(FPL-DEXXX-VG\n-ZZZZ/L-N/N\n-EDDK1225\n-N0000VFR " + bonn + "\n-EDDK0000\n" +
				"-DOF/261128 REG/DEXXX)",
			query: form("altitude", "2000", "route", bonn),
		},
		{
			// No sim airports near either end, no points between.
			file:     "Padova - TrevisoS.Angelo.flightplan",
			airports: airports(),
			fpl: "(FPL-DEXXX-VG\n-ZZZZ/L-N/N\n-ZZZZ1225\n-N0000VFR DCT\n-ZZZZ0000\n" +
				"-DEP/4524N01151E DEST/4539N01212E DOF/261128 REG/DEXXX)",
			query: form("altitude", "2000", "route", "DCT", "rmk", "DEP 4524N01151E DEST 4539N01212E"),
		},
	} {
		t.Run(tc.file, func(t *testing.T) {
			t.Parallel()

			r := parseFile(t, tc.file)
			p := newPlan(t, &r, tc.airports, now())
			p.EET = tc.eet

			if got := p.Message(); got != tc.fpl {
				t.Errorf("FPL\n%s\nwant\n%s", got, tc.fpl)
			}

			// raw has the points in route only.
			got := query(t, &p)
			if raw := strings.Replace(tc.fpl, p.Route, "DCT", 1); got.Get("raw") != raw {
				t.Errorf("raw %q, want %q", got.Get("raw"), raw)
			}

			got.Del("raw")

			if got.Encode() != tc.query.Encode() {
				t.Errorf("query %v, want %v", got, tc.query)
			}
		})
	}
}

// The URL as the browser gets it, spaces as + and the plan's lines apart,
// for the form to read raw as it does SimBrief's; raw and route last.
func TestURL(t *testing.T) {
	t.Parallel()

	r := parseFile(t, "LeipzigHalle - Karlovy Vary.flightplan")
	p := newPlan(t, &r, airports(), now())
	p.EET = 57 * time.Minute

	want := "https://my.vatsim.net/pilots/flightplan?aircraft=DA40&wake_category=L" +
		"&equipment=SDGLOVY&transponder=S&altitude=2000&speed=108&enroute_time=0057" +
		"&fuel_time=0943&alternate=&rmk=&pbn=&nav=&com=&code=" +
		"&raw=%28FPL-DEXXX-VG%0A-DA40%2FL-SDGLOVY%2FS%0A-EDDP1225%0A-N0108VFR+DCT" +
		"%0A-LKKV0057%0A-DOF%2F261128+REG%2FDEXXX%29" +
		"&route=DCT+5122N01156E+DCT+5059N01230E+DCT+5045N01250E+DCT+5039N01308E"

	got, err := p.URL()
	if err != nil || got != want {
		t.Errorf("URL\n%s\nwant\n%s\n%v", got, want, err)
	}
}

// The points go in route only, which keeps the URL under 2000 characters
// up to about 100 points; beyond, there is none, rather than one a
// browser or ShellExecute may cut. SimBrief's URL takes about as many: it
// has no raw, but longer coordinates.
func TestURLLength(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name   string
		url    func(p *forms.Plan) (string, error)
		fits   int
		tooBig error
	}{
		{"VATSIM", (*forms.Plan).URL, 90, forms.ErrTooLong},
		{"SimBrief", (*forms.Plan).SimBrief, 80, forms.ErrTooLongSimBrief},
	} {
		r := parseFile(t, "LeipzigHalle - Karlovy Vary.flightplan")

		// n points a minute apart, after the start.
		more := func(n int) {
			for i := range n {
				p := r.Points[1]
				p.Lat, p.Lon = 49+float64(len(r.Points)+i)/60, 10

				r.Points = slices.Insert(r.Points, 1, p)
			}
		}

		more(tc.fits)

		p := newPlan(t, &r, airports(), now())

		u, err := tc.url(&p)
		if err != nil || len(u) > 2000 {
			t.Errorf("%s, %d points: %d characters, %v", tc.name, len(r.Points), len(u), err)
		}

		more(40)

		p = newPlan(t, &r, airports(), now())

		u, err = tc.url(&p)
		if !errors.Is(err, tc.tooBig) || u != "" {
			t.Errorf("%s, %d points: %d characters, %v", tc.name, len(r.Points), len(u), err)
		}
	}
}

// SimBrief's URL that the fuel and baggage would make too long leaves
// them out, their units too, and says so, up to the points that make it
// too long without them.
func TestSimBriefLinkLength(t *testing.T) {
	t.Parallel()

	r := parseFile(t, "LeipzigHalle - Karlovy Vary.flightplan")
	shorter := ""

	for range 200 {
		p := r.Points[1]
		p.Lat, p.Lon = 49+float64(len(r.Points))/60, 10
		r.Points = slices.Insert(r.Points, 1, p)

		d := newPlan(t, &r, airports(), now())

		u, left, err := d.SimBriefLink()
		leftOut := left.Weights

		switch {
		case errors.Is(err, forms.ErrTooLongSimBrief):
			if shorter == "" || u != "" || leftOut {
				t.Errorf("%d points: too long at once, or %q, %v", len(r.Points), u, leftOut)
			}

			return
		case err != nil:
			t.Fatal(err)
		case !leftOut && (shorter != "" || !strings.Contains(u, "&units=KGS&minfob=")):
			t.Errorf("%d points: weights again, or none: %s", len(r.Points), u)
		case leftOut && (len(u) > forms.MaxURL || strings.Contains(u, "units=") ||
			strings.Contains(u, "minfob") || strings.Contains(u, "cargo=")):
			t.Errorf("%d points: %d characters, %s", len(r.Points), len(u), u)
		case leftOut && shorter == "":
			shorter = u

			s, err := d.SimBrief()
			if err != nil || s != u {
				t.Errorf("SimBrief %s, %v", s, err)
			}
		}
	}

	t.Error("never too long")
}

// A transponder without other equipment is one: 10a has its placeholder
// in raw, empty in the form.
func TestTransponderOnly(t *testing.T) {
	t.Parallel()

	r := parse(
		t,
		`<Aircraft Registration="D-EXXX" Type="DA40" MaximumWeight="1150" Equipment2="S" />`,
		ifr("5000"),
	)
	p := newPlan(t, &r, nil, now())

	q := query(t, &p)
	if lines := strings.Split(p.Message(), "\n-"); lines[1] != "DA40/L-N/S" ||
		q.Get("equipment") != "" || q.Get("transponder") != "S" {
		t.Errorf("FPL %q, query %v", p.Message(), q)
	}
}

// Missing tells each placeholder of the message, and nothing of a plan
// that has everything; a VFR one's level is VFR, never missing.
func TestMissing(t *testing.T) {
	t.Parallel()

	full := parseFile(t, "LeipzigHalle - Karlovy Vary.flightplan")
	known := newPlan(t, &full, airports(), now())
	known.EET = time.Hour

	for _, tc := range []struct {
		name string
		plan forms.Plan
		want []string
	}{
		{"everything known", known, nil},
		{"VFR", forms.Plan{VFR: true}, []string{
			"aircraft type (ZZZZ)", "wake category (L)", "equipment (N)", "speed (N0000)",
			"flight time (0000)",
		}},
		{"IFR", forms.Plan{
			Type: "C172", Wake: "L", Equipment: "S", SpeedKt: 100, EET: time.Hour,
		}, []string{"level (A000)"}},
	} {
		if got := tc.plan.Missing(); !slices.Equal(got, tc.want) {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}
	}
}

// A plan made by hand, not by New, without item 18 has ICAO's 0 there.
func TestWithoutOther(t *testing.T) {
	t.Parallel()

	p := forms.Plan{
		Callsign: "DEXXX", VFR: true, Type: "C172", Wake: "L", Departure: "EDDK",
		Destination: "EDDP", Route: "DCT",
	}

	if fpl := p.Message(); !strings.HasSuffix(fpl, "\n-0)") {
		t.Errorf("FPL %q", fpl)
	}
}

// A plan made by hand has item 13's time in UTC, as SimBrief's does, and
// none without an off-block time, rather than 0000.
func TestMessageTime(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		off  time.Time
		want string
	}{
		{"local", now(), "\n-EDDK1207\n"},
		{"none", time.Time{}, "\n-EDDK0000\n"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			p := forms.Plan{
				Callsign: "DEXXX", VFR: true, Type: "C172", Wake: "L", Departure: "EDDK",
				Destination: "EDDP", Route: "DCT", OffBlock: tc.off,
			}

			if fpl := p.Message(); !strings.Contains(fpl, tc.want) {
				t.Errorf("FPL %q, want %q in it", fpl, tc.want)
			}
		})
	}
}

// A point between that rounds to the one before it, or next to the
// departure or the destination to that, is left out of the route.
func TestRouteRepeats(t *testing.T) {
	t.Parallel()

	r := parse(t, `<AircraftReference Registration="D-EXXX" />`,
		`<PrimaryRoute Start="N450000.00 E0110000.00" Rules="Vfr">`+
			`<RhumbLineRoute To="N450010.00 E0110010.00" />`+ // the departure's minute
			`<RhumbLineRoute To="N451000.00 E0110000.00" />`+
			`<RhumbLineRoute To="N451010.00 E0110000.00" />`+ // the one before's
			`<RhumbLineRoute To="N452000.00 E0110000.00" />`+
			`<RhumbLineRoute To="N453000.00 E0110000.00" />`+ // the destination's
			`<RhumbLineRoute To="N453000.00 E0110000.00" /></PrimaryRoute>`)
	p := newPlan(t, &r, nil, now())

	if p.Route != "DCT 4510N01100E DCT 4520N01100E" {
		t.Errorf("route %q", p.Route)
	}

	// One with a code, e.g. a VOR on the airfield, is kept, also on
	// SimBrief's page, to the second.
	codes := []string{"", "ABC", "", "", "", "XYZ", ""}

	p, err := forms.New(&r, nil, codes, now())
	if err != nil {
		t.Fatal(err)
	}

	if p.Route != "DCT ABC DCT 4510N01100E DCT 4520N01100E DCT XYZ" ||
		p.PreciseRoute != "DCT ABC DCT 451000N0110000E DCT 451010N0110000E "+
			"DCT 452000N0110000E DCT XYZ" {
		t.Errorf("with codes: route %q, precise %q", p.Route, p.PreciseRoute)
	}

	// One of the departure's or the destination's code next to it, e.g.
	// SkyDemon's aerodrome listed twice, is left out; passed over in
	// between, it is kept.
	for _, tc := range []struct {
		name           string
		codes          []string
		route, precise string
	}{
		{
			"aerodromes twice",
			[]string{"EDAA", "EDAA", "", "", "ABC", "EDBB", "EDBB"},
			"DCT 4510N01100E DCT ABC", "DCT 451000N0110000E DCT 451010N0110000E DCT ABC",
		},
		{
			"over both",
			[]string{"EDAA", "ABC", "EDAA", "", "EDBB", "XYZ", "EDBB"},
			"DCT ABC DCT EDAA DCT EDBB DCT XYZ",
			"DCT ABC DCT EDAA DCT 451010N0110000E DCT EDBB DCT XYZ",
		},
		{
			"back over the departure",
			[]string{"EDAA", "ABC", "EDAA", "", "", "EDAA", "EDAA"},
			"DCT ABC DCT EDAA DCT 4520N01100E",
			"DCT ABC DCT EDAA DCT 451010N0110000E DCT 452000N0110000E",
		},
		{
			"only the aerodromes",
			[]string{"EDAA", "EDAA", "EDAA", "EDAA", "EDAA", "EDAA", "EDAA"},
			"DCT", "DCT",
		},
	} {
		p, err := forms.New(&r, nil, tc.codes, now())
		if err != nil {
			t.Fatal(err)
		}

		if p.Route != tc.route || p.PreciseRoute != tc.precise {
			t.Errorf("%s: route %q, precise %q", tc.name, p.Route, p.PreciseRoute)
		}
	}
}

// A point between goes by its code where it has one, an aerodrome's ICAO
// code or a navaid's identifier, else as coordinates: the Bonn-Hangelar
// round with openAIP's codes of Bonn-Hangelar and the Noervenich VOR.
// Without codes, the route is what it always was.
func TestCodes(t *testing.T) {
	t.Parallel()

	r := parseFile(t, "Bonn-Hangelar round.flightplan")
	if len(r.Points) != 8 {
		t.Fatalf("%d points", len(r.Points))
	}

	coords := "DCT 5046N00710E DCT 5034N00710E DCT 5037N00645E DCT 5041N00636E" +
		" DCT 5042N00625E DCT 5049N00638E"

	// codes are 8 codes, those given by index.
	codes := func(byIndex map[int]string) []string {
		out := make([]string, len(r.Points))
		for i, c := range byIndex {
			out[i] = c
		}

		return out
	}

	for _, tc := range []struct {
		name  string
		codes []string
		route string
	}{
		{"none", nil, coords},
		{"all empty", codes(nil), coords},
		{"fewer than points", []string{"", "EDKB"}, "DCT EDKB" + coords[len("DCT 5046N00710E"):]},
		{
			"airport and navaid",
			codes(map[int]string{1: "EDKB", 6: "NVO"}),
			"DCT EDKB DCT 5034N00710E DCT 5037N00645E DCT 5041N00636E DCT 5042N00625E DCT NVO",
		},
		{
			// Not of item 15's letters and digits, or too short or long
			// for a code: coordinates.
			"not codes",
			codes(map[int]string{1: "ED-KB", 2: "nvo", 3: "E", 4: "ABCDEF", 5: "1AB"}),
			coords,
		},
		{
			// The one before's code is no point between; the departure's
			// and destination's, which may be the sim's, are not compared.
			"repeated",
			codes(map[int]string{1: "EDDK", 2: "NVO", 3: "NVO", 6: "EDDK"}),
			"DCT EDDK DCT NVO DCT 5041N00636E DCT 5042N00625E DCT EDDK",
		},
	} {
		p, err := forms.New(&r, airports(), tc.codes, now())
		if err != nil {
			t.Fatal(err)
		}

		if p.Route != tc.route || !strings.Contains(p.Message(), "-N0000VFR "+tc.route+"\n") ||
			query(t, &p).Get("route") != tc.route {
			t.Errorf("%s: route %q, want %q", tc.name, p.Route, tc.route)
		}
	}

	// Byte for byte the URL without codes.
	without := newPlan(t, &r, airports(), now())

	empty, err := forms.New(&r, airports(), codes(nil), now())
	if err != nil {
		t.Fatal(err)
	}

	a, errA := without.URL()
	b, errB := empty.URL()

	if errA != nil || errB != nil || a != b ||
		!strings.HasSuffix(a, "&route="+strings.ReplaceAll(coords, " ", "+")) {
		t.Errorf("URL\n%s\nwith empty codes\n%s\n%v %v", a, b, errA, errB)
	}
}

// The departure and the destination are their aerodromes' official
// codes where they have one, before the sim's airports' idents, which
// they are without, as is ZZZZ without either. A code that is no ICAO
// code, or of a point that is no aerodrome, is not one.
func TestAerodromeCodes(t *testing.T) {
	t.Parallel()

	r := parseFile(t, "Bonn-Hangelar round.flightplan")
	last := len(r.Points) - 1

	notAerodrome := r
	notAerodrome.Points = slices.Clone(r.Points)
	notAerodrome.Points[0].Aerodrome = false

	for _, tc := range []struct {
		name       string
		r          *flightplan.Route
		airports   []position.Airport
		first, end string
		dep, dest  string
		remarks    string
	}{
		{"codes", &r, airports(), "EDKA", "EDKB", "EDKA", "EDKB", ""},
		{"departure's only", &r, airports(), "EDKA", "", "EDKA", "EDDK", ""},
		{"without the sim's", &r, nil, "EDKA", "", "EDKA", "ZZZZ", "DEST 5052N00709E"},
		{"none", &r, airports(), "", "", "EDDK", "EDDK", ""},
		{"no ICAO codes", &r, airports(), "NVO", "ED-K", "EDDK", "EDDK", ""},
		{
			"no aerodrome", &notAerodrome, nil, "EDKA", "", "ZZZZ", "ZZZZ",
			"DEP 5052N00709E DEST 5052N00709E",
		},
	} {
		codes := make([]string, len(r.Points))
		codes[0], codes[last] = tc.first, tc.end

		p, err := forms.New(tc.r, tc.airports, codes, now())
		if err != nil {
			t.Fatal(err)
		}

		if p.Departure != tc.dep || p.Destination != tc.dest || p.Remarks != tc.remarks {
			t.Errorf("%s: departure %s, destination %s, remarks %q", tc.name,
				p.Departure, p.Destination, p.Remarks)
		}
	}
}

// The alternate of both forms is the route's first, by its code after the
// points', else the sim's; without either, ZZZZ with its position in item
// 18 and the remarks for VATSIM, and none for SimBrief.
func TestAlternate(t *testing.T) {
	t.Parallel()

	r := parseFile(t, "Bonn-Hangelar round.flightplan")
	leipzig := flightplan.Point{Lat: 51.42, Lon: 12.24, Aerodrome: true}
	strip := flightplan.Point{Lat: 50.5, Lon: 7.25, Aerodrome: true}

	for _, tc := range []struct {
		name                     string
		alternates               []flightplan.Point
		code                     string
		want, altn, fpl, remarks string
	}{
		{"none", nil, "", "", "", "-EDDK0000\n", ""},
		{"the sim's", []flightplan.Point{leipzig}, "", "EDDP", "EDDP", "-EDDK0000 EDDP\n", ""},
		{"its code", []flightplan.Point{leipzig}, "EDKB", "EDKB", "EDKB", "-EDDK0000 EDKB\n", ""},
		{"the first", []flightplan.Point{leipzig, strip}, "", "EDDP", "EDDP", "-EDDK0000 EDDP\n", ""},
		{
			"without a code",
			[]flightplan.Point{strip, leipzig},
			"", "ZZZZ", "",
			"-EDDK0000 ZZZZ\n", "ALTN 5030N00715E",
		},
	} {
		r.Alternates = tc.alternates

		p, err := forms.New(&r, airports(), append(make([]string, len(r.Points)), tc.code), now())
		if err != nil {
			t.Fatal(err)
		}

		fpl := p.Message()
		other := strings.Contains(fpl, " ALTN/5030N00715E)")

		if q := query(t, &p); p.Alternate != tc.want || q.Get("alternate") != tc.want ||
			q.Get("rmk") != tc.remarks || !strings.Contains(fpl, tc.fpl) ||
			other != (tc.remarks != "") {
			t.Errorf("%s: %q, rmk %q, %s", tc.name, p.Alternate, q.Get("rmk"), fpl)
		}

		link, err := p.SimBrief()
		if err != nil {
			t.Fatal(err)
		}

		u, err := url.Parse(link)
		if err != nil || u.Query().Get("altn") != tc.altn ||
			u.Query().Has("altn") != (tc.altn != "") {
			t.Errorf("%s: SimBrief %s, %v", tc.name, link, err)
		}
	}
}

// A route needs a departure and a destination, and its aircraft a
// registration for the callsign, of at most 7 characters.
func TestRefused(t *testing.T) {
	t.Parallel()

	r := parseFile(t, "Padova - TrevisoS.Angelo.flightplan")
	short := r
	short.Points = r.Points[:1]

	_, err := forms.New(&short, nil, nil, now())
	if err == nil {
		t.Error("a plan of one point")
	}

	r.Aircraft.Registration = " - "

	_, err = forms.New(&r, nil, nil, now())
	if err == nil {
		t.Error("a plan without a callsign")
	}

	r.Aircraft.Registration = "D-EABCDEF"

	_, err = forms.New(&r, nil, nil, now())
	if err == nil || !strings.Contains(err.Error(), "longer than the 7 characters") ||
		!strings.HasSuffix(err.Error(), ": DEABCDEF") {
		t.Errorf("a callsign of 8: %v", err)
	}

	r.Aircraft.Registration = "D-EABCDE"

	_, err = forms.New(&r, nil, nil, now())
	if err != nil {
		t.Errorf("a callsign of 7: %v", err)
	}
}

const ifrRoute = `<PrimaryRoute Start="N450000.00 E0110000.00" StartType="Aerodrome" Level="%s"` +
	` Rules="Ifr" CruiseProfile="Cruise"><RhumbLineRoute To="N460000.00 E0110000.00" ToType="Aerodrome" />` +
	`<WeightBalance><LoadingPoint Name="Fuel" Weight="300" /></WeightBalance></PrimaryRoute>`

func ifr(level string) string { return strings.Replace(ifrRoute, "%s", level, 1) }

// What the aircraft written into the route says, item by item.
func TestAircraft(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, aircraft, level string
		eet                   time.Duration
		// item9 to item15 are the FPL's lines, without the dash.
		item9, item15, item16 string
		other                 []string
		remarks               string
		speed, altitude       int
		endurance             string
	}{
		{
			// 300 kg less 20, and 10 unusable, at 40 an hour.
			name: "IFR, flight level, Mode S, PBN",
			aircraft: `<Aircraft Registration="n-172sb" Type="c172" MaximumWeight="1111" Equipment1="SDFGRY"` +
				` Equipment2="EB1" PbnEquipment="B2 D2" OtherCommsEquipment="" OtherNavEquipment="RNVD1E2A1"` +
				` HexCode="a1b2c3" TaxiFuel="20" FuelMeasurementType="Mass"><CruiseProfiles>` +
				`<CruiseProfile Name="Cruise" AirspeedType="True"><Entry Level="5000" Airspeed="110" FuelBurn="40" />` +
				`<Entry Level="7000" Airspeed="130" FuelBurn="40" /></CruiseProfile></CruiseProfiles>` +
				`<LoadingPoints><FuelLoadingPoint Name="Fuel" Capacity="400" Unusable="10" />` +
				`</LoadingPoints></Aircraft>`,
			level:  "FL60",
			eet:    30 * time.Minute,
			item9:  "C172/L-SDFGRY/EB1",
			item15: "N0120F060 DCT",
			item16: "ZZZZ0030",
			other: []string{
				"PBN/B2D2", "NAV/RNVD1E2A1", "DEP/4500N01100E", "DEST/4600N01100E",
				"REG/N172SB", "CODE/A1B2C3",
			},
			remarks:   "DEP 4500N01100E DEST 4600N01100E",
			speed:     120,
			altitude:  6000,
			endurance: "0645",
		},
		{
			// Indicated 100 kt at 5000 ft is 110 kt true; S is added for V,
			// O and L; no Mode S in 000000.
			name: "IFR, altitude, indicated airspeed, medium",
			aircraft: `<Aircraft Registration="D-IXXX" Type="Twin Otter" MaximumWeight="7001" Equipment1="LOVDG"` +
				` HexCode="000000"><CruiseProfiles><CruiseProfile Name="Cruise" AirspeedType="Indicated"` +
				` Airspeed="100" FuelBurn="0" /></CruiseProfiles></Aircraft>`,
			level:    "5000",
			eet:      33 * time.Minute,
			item9:    "ZZZZ/M-SLOVDG/N",
			item15:   "N0110A050 DCT",
			item16:   "ZZZZ0033",
			other:    []string{"DEP/4500N01100E", "DEST/4600N01100E", "REG/DIXXX", "TYP/TWIN OTTER"},
			remarks:  "DEP 4500N01100E DEST 4600N01100E TYP TWIN OTTER",
			speed:    110,
			altitude: 5000,
		},
		{
			// A speed and a burn of almost 0: the longest time shown.
			name: "almost no speed, no burn",
			aircraft: `<Aircraft Registration="D-EXXX" Type="DA40" FuelMeasurementType="Mass"><CruiseProfiles>` +
				`<CruiseProfile Name="Cruise" AirspeedType="True" Airspeed="1e-300" FuelBurn="1e-300" />` +
				`</CruiseProfiles><LoadingPoints><FuelLoadingPoint Name="Fuel" /></LoadingPoints></Aircraft>`,
			level:     "FL60",
			eet:       99*time.Hour + 59*time.Minute,
			item9:     "DA40/L-N/N",
			item15:    "N0000F060 DCT",
			item16:    "ZZZZ9959",
			other:     []string{"DEP/4500N01100E", "DEST/4600N01100E", "REG/DEXXX"},
			remarks:   "DEP 4500N01100E DEST 4600N01100E",
			altitude:  6000,
			endurance: "9959",
		},
		{
			// Without a speed or a level, placeholders.
			name: "heavy, no level",
			aircraft: `<Aircraft Registration="N744" Type="B744" MaximumWeight="396893"` +
				` Equipment1="SDE2E3FGHIJ2J3J4J5M1RWXY" Equipment2="LB1D1" />`,
			item9:   "B744/H-SDE2E3FGHIJ2J3J4J5M1RWXY/LB1D1",
			item15:  "N0000A000 DCT",
			item16:  "ZZZZ0000",
			other:   []string{"DEP/4500N01100E", "DEST/4600N01100E", "REG/N744"},
			remarks: "DEP 4500N01100E DEST 4600N01100E",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			r := parse(t, tc.aircraft, ifr(tc.level))
			p := newPlan(t, &r, nil, now())
			p.EET = tc.eet
			lines := strings.Split(p.Message(), "\n-")

			if len(lines) != 6 || lines[1] != tc.item9 || lines[3] != tc.item15 ||
				lines[4] != tc.item16 {
				t.Errorf("FPL %q", p.Message())
			}

			other := slices.DeleteFunc(slices.Clone(p.Other), func(s string) bool {
				return strings.HasPrefix(s, "DOF/")
			})
			if !slices.Equal(other, tc.other) || p.Remarks != tc.remarks ||
				p.SpeedKt != tc.speed || p.LevelFt != tc.altitude {
				t.Errorf("other %q, remarks %q, speed %d, level %d",
					p.Other, p.Remarks, p.SpeedKt, p.LevelFt)
			}

			if q := query(t, &p); q.Get("fuel_time") != tc.endurance || q.Get("rmk") != tc.remarks {
				t.Errorf("query %v", q)
			}
		})
	}
}

// A type is ZZZZ with TYP/ where it is no designator, also where the pilot
// entered ZZZZ itself: then it is the aircraft's name, and without one no type
// is known, which the pilot is told.
func TestAircraftType(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ name, typ, want, typ18 string }{
		{"Savannah S", "ZZZZ", "ZZZZ", "TYP/SAVANNAH S"},
		{"Savannah S", " zzzz ", "ZZZZ", "TYP/SAVANNAH S"},
		{"Savannah S", "DA 40", "ZZZZ", "TYP/DA 40"},
		{"Savannah S", "DA40", "DA40", ""},
		{"", "ZZZZ", "", ""},
		{"?", "ZZZZ", "", ""},
		{"Savannah S", "?", "", ""},
	} {
		r := parse(
			t,
			`<Aircraft Name="`+tc.name+`" Registration="D-MXYZ" Type="`+tc.typ+`" />`,
			ifr("5000"),
		)
		p := newPlan(t, &r, nil, now())

		at := slices.IndexFunc(p.Other, func(s string) bool { return strings.HasPrefix(s, "TYP/") })
		if p.Type != tc.want || at < 0 != (tc.typ18 == "") || at >= 0 && p.Other[at] != tc.typ18 {
			t.Errorf("%q, %q: %q, %q", tc.typ, tc.name, p.Type, p.Other)
		}

		if told := slices.Contains(p.Missing(), "aircraft type (ZZZZ)"); told != (tc.want == "") {
			t.Errorf("%q, %q: missing %q", tc.typ, tc.name, p.Missing())
		}
	}
}

// Off blocks 15 minutes from now, rounded up to 5, in UTC, with its date;
// the route's departure time instead, if it is that late, within a day.
func TestOffBlock(t *testing.T) {
	t.Parallel()

	r := parseFile(t, "Padova - TrevisoS.Angelo.flightplan")

	for _, tc := range []struct {
		now       time.Time
		time, dof string
	}{
		{time.Date(2026, 11, 28, 12, 10, 0, 0, time.UTC), "1225", "261128"},
		{time.Date(2026, 11, 28, 12, 10, 1, 0, time.UTC), "1230", "261128"},
		{time.Date(2026, 12, 31, 23, 50, 0, 0, time.UTC), "0005", "270101"},
		{time.Date(2027, 1, 1, 0, 30, 0, 0, time.FixedZone("CET", 3600)), "2345", "261231"},
	} {
		p := newPlan(t, &r, nil, tc.now)
		lines := strings.Split(p.Message(), "\n-")

		if lines[2] != "ZZZZ"+tc.time || !slices.Contains(p.Other, "DOF/"+tc.dof) {
			t.Errorf("%v: %q", tc.now, p.Message())
		}
	}

	now := time.Date(2026, 11, 28, 17, 0, 0, 0, time.UTC)

	for _, tc := range []struct {
		planned   time.Time
		time, dof string
	}{
		{time.Date(2026, 11, 28, 18, 55, 30, 0, time.FixedZone("CET", 3600)), "1755", "261128"},
		{time.Date(2026, 11, 28, 17, 15, 0, 0, time.UTC), "1715", "261128"},
		{time.Date(2026, 11, 28, 17, 14, 0, 0, time.UTC), "1715", "261128"},
		{time.Date(2026, 11, 29, 17, 0, 0, 0, time.UTC), "1700", "261129"},
		{time.Date(2026, 11, 29, 17, 1, 0, 0, time.UTC), "1715", "261128"},
		{time.Date(2026, 11, 28, 9, 0, 0, 0, time.UTC), "1715", "261128"},
	} {
		r.Departure = tc.planned

		p := newPlan(t, &r, nil, now)
		if got := p.OffBlock.Format("1504"); got != tc.time ||
			!slices.Contains(p.Other, "DOF/"+tc.dof) {
			t.Errorf("planned %v: %s, %q, want %s, DOF/%s", tc.planned, got, p.Other, tc.time,
				tc.dof)
		}
	}

	// Its minute, as the form tells it, not its seconds, counts: 17:15
	// is less than 15 minutes after 17:00:40.
	r.Departure = time.Date(2026, 11, 28, 17, 15, 50, 0, time.UTC)

	p := newPlan(t, &r, nil, now.Add(40*time.Second))
	if got := p.OffBlock.Format("1504"); got != "1720" {
		t.Errorf("seconds past the lead: %s, want 1720", got)
	}
}

// A plan told to leave at another time has that in the message and VATSIM's
// form, with its date.
func TestLeaveAt(t *testing.T) {
	t.Parallel()

	r := parseFile(t, "Padova - TrevisoS.Angelo.flightplan")
	p := newPlan(t, &r, nil, time.Date(2026, 11, 28, 12, 10, 0, 0, time.UTC))

	p.LeaveAt(time.Date(2026, 12, 1, 0, 30, 50, 0, time.FixedZone("CET", 3600)))

	message := p.Message()
	if !strings.Contains(message, "-ZZZZ2330\n") || !strings.Contains(message, " DOF/261130 ") ||
		strings.Count(message, "DOF/") != 1 || query(t, &p).Get("raw") != message {
		t.Errorf("%s\n%s", message, query(t, &p).Get("raw"))
	}
}

// Only an ICAO code is one: the sim has codes of its own for strips
// without, and an airport over a nautical mile away is another.
func TestAerodromes(t *testing.T) {
	t.Parallel()

	r := parseFile(t, "Padova - TrevisoS.Angelo.flightplan")

	start, end := r.Points[0], r.Points[1]
	p := newPlan(t, &r, []position.Airport{
		{Ident: "LI12", Lat: start.Lat, Lon: start.Lon},
		{Ident: "LIPH", Lat: end.Lat + 0.02, Lon: end.Lon},
	}, now())

	if p.Departure != "ZZZZ" || p.Destination != "ZZZZ" {
		t.Errorf("departure %s, destination %s", p.Departure, p.Destination)
	}

	p = newPlan(t, &r, []position.Airport{
		{Ident: "LIPU", Lat: start.Lat, Lon: start.Lon},
		{Ident: "LIPH", Lat: end.Lat + 0.01, Lon: end.Lon},
	}, now())

	if p.Departure != "LIPU" || p.Destination != "LIPH" || p.Remarks != "" ||
		slices.ContainsFunc(p.Other, func(s string) bool { return strings.HasPrefix(s, "DE") }) {
		t.Errorf("plan %+v", p)
	}
}

// Coordinates round to the minute, also up into the next degree, and
// carry their hemisphere.
func TestCoordinates(t *testing.T) {
	t.Parallel()

	r := parse(t, `<AircraftReference Registration="D-EXXX" />`,
		`<PrimaryRoute Start="S334649.50 W0701442.00" Rules="Vfr">`+
			`<RhumbLineRoute To="N505959.90 E0075930.00" /><RhumbLineRoute To="S000029.00 W0000031.00" />`+
			`<RhumbLineRoute To="N000000.00 E0000000.00" /></PrimaryRoute>`)
	p := newPlan(t, &r, nil, now())

	if p.Route != "DCT 5100N00800E DCT 0000N00001W" ||
		!slices.Contains(p.Other, "DEP/3347S07015W") || p.LevelFt != 0 {
		t.Errorf("plan %+v", p)
	}

	q := query(t, &p)
	if q.Get("altitude") != "" || q.Get("speed") != "" || q.Get("fuel_time") != "" {
		t.Errorf("query %v", q)
	}
}

// An IFR route at MSL, with altitudes for its legs, is planned at the
// highest, a flight level as given; without any, item 15 has placeholders.
func TestIFRLevels(t *testing.T) {
	t.Parallel()

	const aircraft = `<Aircraft Registration="D-EXXX"><CruiseProfiles>` +
		`<CruiseProfile Name="Cruise" AirspeedType="True" Airspeed="100" FuelBurn="20" />` +
		`</CruiseProfiles></Aircraft>`

	for _, tc := range []struct {
		name, legs  string
		item15, alt string
	}{
		{
			name: "altitudes",
			legs: `<RhumbLineRoute To="N451000.00 E0110000.00" Level="3500" />` +
				`<RhumbLineRoute To="N452000.00 E0110000.00" Level="4500" />`,
			item15: "N0100A045 DCT 4510N01100E", alt: "4500",
		},
		{
			name: "flight level",
			legs: `<RhumbLineRoute To="N451000.00 E0110000.00" Level="4500" />` +
				`<RhumbLineRoute To="N452000.00 E0110000.00" Level="FL65" />`,
			item15: "N0100F065 DCT 4510N01100E", alt: "6500",
		},
		{
			// Rounded to the nearest hundred feet.
			name:   "rounded",
			legs:   `<RhumbLineRoute To="N451000.00 E0110000.00" Level="2450" />`,
			item15: "N0100A025 DCT", alt: "2450",
		},
		{
			name:   "none",
			legs:   `<RhumbLineRoute To="N451000.00 E0110000.00" />`,
			item15: "N0100A000 DCT", alt: "",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			r := parse(t, aircraft, `<PrimaryRoute Start="N450000.00 E0110000.00" Level="MSL"`+
				` Rules="Ifr" CruiseProfile="Cruise">`+tc.legs+`</PrimaryRoute>`)
			p := newPlan(t, &r, nil, now())

			lines := strings.Split(p.Message(), "\n-")
			if len(lines) != 6 || lines[3] != tc.item15 || lines[1] != "ZZZZ/L-N/N" {
				t.Errorf("FPL %q", p.Message())
			}

			q := query(t, &p)
			if q.Get("altitude") != tc.alt || q.Get("speed") != "100" || q.Get("aircraft") != "" ||
				!q.Has("wake_category") || q.Get("wake_category") != "" {
				t.Errorf("query %v", q)
			}
		})
	}
}
