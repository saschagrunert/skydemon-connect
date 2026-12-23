package routeserver_test

import (
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver/formopen"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// simbriefRequest is a request to /simbrief.
func simbriefRequest(
	t *testing.T,
	s http.Handler,
	method, origin string,
	header map[string]string,
) *httptest.ResponseRecorder {
	t.Helper()

	return requestTo(t, s, "/simbrief", method, origin, header)
}

// /simbrief is guarded as /vatsim: the sim's preflight is answered, a web
// page's, its POST, a POST without the header and another host's are
// refused, and another path isn't found.
func TestSimBriefRefused(t *testing.T) {
	t.Parallel()

	browser := &opener{}
	s, _ := vatsimServer(t, true, browser)

	preflight := map[string]string{
		"Access-Control-Request-Method":  http.MethodPost,
		"Access-Control-Request-Headers": routeserver.FileHeader,
	}

	rec := simbriefRequest(t, s, http.MethodOptions, coui, preflight)
	if rec.Code != http.StatusNoContent ||
		rec.Header().Get("Access-Control-Allow-Origin") != coui ||
		rec.Header().Get("Access-Control-Allow-Headers") != routeserver.FileHeader {
		t.Errorf("sim's preflight: %d %v", rec.Code, rec.Header())
	}

	for _, tc := range []struct {
		name, method, origin string
		header               map[string]string
		code                 int
	}{
		{"web page's preflight", http.MethodOptions, "https://example.com", preflight, http.StatusForbidden},
		{"web page's POST", http.MethodPost, "https://example.com", file(), http.StatusForbidden},
		{"web page's null origin", http.MethodPost, "null", file(), http.StatusForbidden},
		{"without the header", http.MethodPost, coui, nil, http.StatusForbidden},
		{"GET", http.MethodGet, coui, file(), http.StatusMethodNotAllowed},
	} {
		rec := simbriefRequest(t, s, tc.method, tc.origin, tc.header)
		if rec.Code != tc.code {
			t.Errorf("%s: %d %v", tc.name, rec.Code, rec.Header())
		}
	}

	if rec := requestTo(t, s, "/simbriefx", http.MethodPost, coui, file()); rec.Code !=
		http.StatusNotFound {
		t.Errorf("another path: %d", rec.Code)
	}

	req := httptest.NewRequestWithContext(t.Context(), http.MethodPost,
		"http://evil.example/simbrief", nil)
	req.Header.Set(routeserver.FileHeader, "1")

	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)

	if rec.Code != http.StatusForbidden || browser.count() != 0 {
		t.Errorf("other host: %d, opened %v", rec.Code, browser.opened)
	}
}

// SimBrief's page opens for the newest route once per few seconds, its
// few seconds its own: VATSIM's form opens meanwhile, and the other way
// round.
func TestSimBriefOpens(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		browser := &opener{}
		s, out := vatsimServer(t, true, browser)

		rec := simbriefRequest(t, s, http.MethodPost, coui, file())
		if rec.Code != http.StatusNoContent || browser.count() != 1 ||
			!strings.HasPrefix(browser.opened[0], forms.SimBriefURL+"?orig=EDDP&") ||
			!strings.Contains(browser.opened[0],
				"&type=DA40&reg=D-EXXX&callsign=DEXXX&pax=1&units=KGS&minfob=0.119"+
					"&minfob_units=wgt&cargo=0.013&fl=2000&") {
			t.Fatalf("%d, opened %v", rec.Code, browser.opened)
		}

		if rec := simbriefRequest(t, s, http.MethodPost, coui, file()); rec.Code !=
			http.StatusTooManyRequests || rec.Body.String() != "just opened\n" {
			t.Errorf("again: %d %q", rec.Code, rec.Body.String())
		}

		if rec := request(t, s, http.MethodPost, coui, file()); rec.Code != http.StatusNoContent ||
			browser.count() != 2 || !strings.HasPrefix(browser.opened[1], forms.FormURL+"?") {
			t.Errorf("VATSIM's: %d, opened %v", rec.Code, browser.opened)
		}

		err := s.OpenSimBriefRoute("the tray", 0, "")
		if !errors.Is(err, routeserver.ErrJustOpened) {
			t.Errorf("tray: %v", err)
		}

		time.Sleep(5 * time.Second)

		err = s.OpenSimBriefRoute("the tray", 0, "")
		if err != nil || browser.count() != 3 {
			t.Errorf("later: %v, opened %d", err, browser.count())
		}

		if !strings.Contains(out.String(), "route: SimBrief's dispatch page opened for the EFB") ||
			!strings.Contains(out.String(), "route: SimBrief's dispatch page opened for the tray") {
			t.Errorf("log:\n%s", out.String())
		}
	})
}

// SimBrief's page gives the route's fuel and baggage in the units of the
// pilot's latest SimBrief plan: the same route opens again at once in the
// other units, then not.
func TestSimBriefUnits(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	copyRoute(t, dir, "LeipzigHalle - Karlovy Vary.flightplan", time.Now())

	var pounds atomic.Bool

	browser := &opener{}
	s := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: log.New(&testutil.Buffer{}, "", 0),
		Airports: airports, Open: browser.open,
		SimBriefPounds: func() (bool, bool) { return pounds.Load(), true },
	})

	// 148 L of diesel less 6 L unusable, at 0.84 kg/L, 119.28 kg, or
	// 263 lb; 12.5 kg of baggage, to the kg 13, or 28 lb.
	inKg := "&pax=1&units=KGS&minfob=0.119&minfob_units=wgt&cargo=0.013&fl="
	inLb := "&pax=1&units=LBS&minfob=0.263&minfob_units=wgt&cargo=0.028&fl="

	err := s.OpenSimBriefRoute("the tray", 0, "")
	if err != nil || browser.count() != 1 || !strings.Contains(browser.opened[0], inKg) {
		t.Fatalf("kg: %v, opened %v", err, browser.opened)
	}

	pounds.Store(true)

	err = s.OpenSimBriefRoute("the tray", 0, "")
	if err != nil || browser.count() != 2 || !strings.Contains(browser.opened[1], inLb) {
		t.Fatalf("lb: %v, opened %v", err, browser.opened)
	}

	err = s.OpenSimBriefRoute("the tray", 0, "")
	if !errors.Is(err, routeserver.ErrJustOpened) {
		t.Errorf("again: %v", err)
	}
}

// Without a SimBrief plan of the pilot's known, SimBrief's page gets
// pounds for an aircraft SkyDemon shows the fuel in pounds of, or of a US
// registration, not for US gallons, else kg; the latest plan's units go
// before either.
func TestSimBriefUnitsLikely(t *testing.T) {
	t.Parallel()

	const (
		inLb  = `FuelMeasurementType="Mass" FuelMeasurementMassType="Pounds"`
		inUSG = `FuelMeasurementType="Volume" FuelMeasurementVolumeType="USGallons"`
	)

	inKg := func() (bool, bool) { return false, true }
	unknown := func() (bool, bool) { return false, false }

	for _, tc := range []struct {
		name, reg, shown string
		pounds           func() (bool, bool)
		want             string
	}{
		{"of the US", "N123AB", inUSG, unknown, "LBS"},
		{"of the US, no func", "n-123ab", "", nil, "LBS"},
		{"of the US, its plans in kg", "N123AB", inLb, inKg, "KGS"},
		{"in pounds", "D-EXXX", inLb, unknown, "LBS"},
		{"in US gallons", "D-EXXX", inUSG, unknown, "KGS"},
		{"no US registration", "NX-123", "", unknown, "KGS"},
		{"no registration", "", "", nil, "KGS"},
	} {
		dir := t.TempDir()

		err := os.WriteFile(filepath.Join(dir, "Test.flightplan"), []byte(
			`<DivelementsFlightPlanner><Aircraft Registration="`+tc.reg+`" `+tc.shown+` />`+
				`<PrimaryRoute Start="N450000.00 E0110000.00">`+
				`<RhumbLineRoute To="N460000.00 E0110000.00" />`+
				`<WeightBalance><LoadingPoint Name="Baggage" Weight="12.50" /></WeightBalance>`+
				`</PrimaryRoute></DivelementsFlightPlanner>`), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		browser := &opener{}
		s := routeserver.New(&routeserver.Config{
			Dir: dir, Plugin: plugin, Log: log.New(&testutil.Buffer{}, "", 0),
			Airports: airports, Open: browser.open, SimBriefPounds: tc.pounds,
		})

		err = s.OpenSimBriefRoute("the tray", 0, "")
		if err != nil || browser.count() != 1 ||
			!strings.Contains(browser.opened[0], "units="+tc.want+"&") {
			t.Errorf("%s: %v, opened %v, want %s", tc.name, err, browser.opened, tc.want)
		}
	}
}

// SimBrief's page names the pilot's SimBrief airframe known for the
// route's registration, of its type, not a newer one of another, by its
// Internal ID, without reg, the callsign kept, which the log says; once
// it is known, the same route opens again at once. VATSIM's form doesn't
// ask for it.
func TestSimBriefAirframeNamed(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	copyRoute(t, dir, "LeipzigHalle - Karlovy Vary.flightplan", time.Now())

	var (
		guard sync.Mutex
		asked []string
		known []forms.SimBriefAirframe
	)

	airframes := func(registration string) []forms.SimBriefAirframe {
		guard.Lock()
		defer guard.Unlock()

		asked = append(asked, registration)

		return known
	}

	var out testutil.Buffer

	browser := &opener{}
	s := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: log.New(&out, "", 0),
		Airports: airports, Open: browser.open, SimBriefAirframes: airframes,
	})

	err := s.OpenSimBriefRoute("the tray", 0, "")
	if err != nil || browser.count() != 1 || !strings.Contains(browser.opened[0], "&reg=D-EXXX&") ||
		!strings.Contains(out.String(), "route: SimBrief's dispatch page: D-EXXX's type ") {
		t.Fatalf("none known: %v, opened %v, log:\n%s", err, browser.opened, out.String())
	}

	guard.Lock()
	known = []forms.SimBriefAirframe{
		{ID: "123456_1", Type: "C182", ICAO: "C182"},
		{ID: "123456_1582090020", Type: "DA40", ICAO: "DA40"},
	}
	guard.Unlock()

	err = s.OpenSimBriefRoute("the tray", 0, "")
	if err != nil || browser.count() != 2 {
		t.Fatalf("known: %v, opened %v", err, browser.opened)
	}

	u, err := url.Parse(browser.opened[1])
	if err != nil {
		t.Fatal(err)
	}

	q := u.Query()
	if q.Get("type") != "123456_1582090020" || q.Has("reg") || q.Get("callsign") != "DEXXX" ||
		q.Get("orig") == "" || q.Get("minfob") == "" {
		t.Errorf("known: %v", q)
	}

	if !strings.Contains(out.String(),
		"route: SimBrief's dispatch page: your airframe D-EXXX from SimBrief, by its ID\n") {
		t.Errorf("log:\n%s", out.String())
	}

	err = s.OpenSimBriefRoute("the tray", 0, "")
	if !errors.Is(err, routeserver.ErrJustOpened) {
		t.Errorf("again: %v", err)
	}

	err = s.OpenVATSIMRoute("the tray", 0, "")
	if err != nil {
		t.Fatal(err)
	}

	guard.Lock()
	defer guard.Unlock()

	if len(asked) != 3 || asked[0] != "D-EXXX" {
		t.Errorf("asked for %q", asked)
	}
}

// A route of so many points that its baggage would make SimBrief's URL
// too long opens the page without it, which the log says.
func TestSimBriefWeightsLeftOut(t *testing.T) {
	t.Parallel()

	// n points a minute apart, and 12.5 kg of baggage.
	flightPlan := func(n int) string {
		var legs strings.Builder
		for i := range n {
			fmt.Fprintf(&legs, `<RhumbLineRoute To="N%02d%02d00.00 E0110000.00" />`,
				46+i/60, i%60)
		}

		return `<DivelementsFlightPlanner><AircraftReference Registration="D-EXXX" />` +
			`<PrimaryRoute Start="N450000.00 E0110000.00">` + legs.String() +
			`<WeightBalance><LoadingPoint Name="Pilot" Weight="80.00" />` +
			`<LoadingPoint Name="Baggage" Weight="12.50" /></WeightBalance>` +
			`</PrimaryRoute></DivelementsFlightPlanner>`
	}

	// The fewest points that leave it out, as forms has them.
	n := 0

	for i := 60; i < 120 && n == 0; i++ {
		routes, _, err := flightplan.ParseRoutes(strings.NewReader(flightPlan(i)), nil)
		if err != nil {
			t.Fatal(err)
		}

		p, err := forms.Draft(&routes[0], airports(), nil, time.Now())
		if err != nil {
			t.Fatal(err)
		}

		_, leftOut, err := p.SimBriefLink()
		if err == nil && leftOut {
			n = i
		}
	}

	dir := t.TempDir()

	err := os.WriteFile(filepath.Join(dir, "Long.flightplan"), []byte(flightPlan(n)), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	var out testutil.Buffer

	browser := &opener{}
	s := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: log.New(&out, "", 0), Airports: airports,
		Open: browser.open,
	})

	err = s.OpenSimBriefRoute("the tray", 0, "")
	if n == 0 || err != nil || browser.count() != 1 ||
		strings.Contains(browser.opened[0], "cargo=") ||
		!strings.Contains(out.String(), "route: SimBrief's dispatch page: the fuel and the "+
			"baggage are left out, as the route has too many points for them as well") {
		t.Errorf("%d points: %v, opened %v, log:\n%s", n, err, browser.opened, out.String())
	}
}

// A route without a registration has no VATSIM form, but SimBrief's page,
// where the pilot types the callsign in.
func TestSimBriefNoRegistration(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path := copyRoute(t, dir, "LeipzigHalle - Karlovy Vary.flightplan", time.Now())

	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}

	err = os.WriteFile(path, []byte(strings.ReplaceAll(string(b), `"D-EXXX"`, `""`)), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	browser := &opener{}
	s := routeserver.New(
		&routeserver.Config{
			Dir:      dir,
			Plugin:   plugin,
			Log:      log.New(&testutil.Buffer{}, "", 0),
			Airports: airports,
			Open:     browser.open,
		},
	)

	if rec := request(t, s, http.MethodPost, coui, file()); rec.Code !=
		http.StatusUnprocessableEntity || !strings.Contains(rec.Body.String(), "registration") {
		t.Errorf("VATSIM: %d %q", rec.Code, rec.Body.String())
	}

	rec := simbriefRequest(t, s, http.MethodPost, coui, file())
	if rec.Code != http.StatusNoContent || browser.count() != 1 ||
		strings.Contains(browser.opened[0], "callsign=") {
		t.Errorf("SimBrief: %d, opened %v", rec.Code, browser.opened)
	}
}

// Without a route, or without forms, nothing opens; a browser that
// doesn't open says so, and the next tap tries again.
func TestSimBriefFails(t *testing.T) {
	t.Parallel()

	s, _ := vatsimServer(t, true, nil)
	if rec := simbriefRequest(
		t,
		s,
		http.MethodPost,
		coui,
		file(),
	); rec.Code != http.StatusNotFound {
		t.Errorf("without forms: %d", rec.Code)
	}

	err := s.OpenSimBriefRoute("the tray", 0, "")
	if !errors.Is(err, formopen.ErrNotOpened) {
		t.Errorf("OpenSimBriefRoute without forms: %v", err)
	}

	browser := &opener{}

	s, _ = vatsimServer(t, false, browser)
	if rec := simbriefRequest(
		t,
		s,
		http.MethodPost,
		coui,
		file(),
	); rec.Code != http.StatusNotFound ||
		rec.Body.String() != "no route saved yet\n" ||
		browser.count() != 0 {
		t.Errorf("without a route: %d %q", rec.Code, rec.Body.String())
	}

	browser = &opener{err: errNoBrowser}
	s, out := vatsimServer(t, true, browser)

	for range 2 {
		if rec := simbriefRequest(t, s, http.MethodPost, coui, file()); rec.Code !=
			http.StatusInternalServerError || rec.Body.String() != "no browser opened\n" {
			t.Errorf("failed open: %d %q", rec.Code, rec.Body.String())
		}
	}

	if browser.count() != 2 ||
		!strings.Contains(out.String(), "route: SimBrief's dispatch page: no browser") {
		t.Errorf("opened %d, log:\n%s", browser.count(), out.String())
	}
}

// While one form is being opened, a request for it is told so, and the
// other form opens.
func TestSimBriefBeingOpened(t *testing.T) {
	t.Parallel()

	simbrief := func(s *routeserver.Server, client string) error {
		return s.OpenSimBriefRoute(client, 0, "")
	}
	vatsimOpen := func(s *routeserver.Server, client string) error {
		return s.OpenVATSIMRoute(client, 0, "")
	}

	for _, tc := range []struct {
		name        string
		slow        string
		first, next func(*routeserver.Server, string) error
	}{
		{"SimBrief's", forms.SimBriefURL, simbrief, vatsimOpen},
		{"VATSIM's", forms.FormURL, vatsimOpen, simbrief},
	} {
		started, release := make(chan struct{}), make(chan struct{})
		s := vatsimOpening(t, func(u string) error {
			if strings.HasPrefix(u, tc.slow) {
				close(started)
				<-release
			}

			return nil
		}, "")

		done := make(chan error)

		go func() { done <- tc.first(s, "the tray") }()

		<-started

		err := tc.first(s, "the EFB")
		if !errors.Is(err, routeserver.ErrBeingOpened) {
			t.Errorf("%s while it opens: %v", tc.name, err)
		}

		err = tc.next(s, "the EFB")
		if err != nil {
			t.Errorf("the other while %s opens: %v", tc.name, err)
		}

		close(release)

		err = <-done
		if err != nil {
			t.Errorf("%s: %v", tc.name, err)
		}
	}
}

// SimBrief's page opened, for the EFB app or the tray, is told, with the
// departure and the destination it was given, so that a plan made there
// stays in SimBrief; neither a page not opened, nor VATSIM's form.
func TestSimBriefOpenedTold(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		browser := &opener{}

		var told []string

		dir := t.TempDir()
		copyRoute(t, dir, "LeipzigHalle - Karlovy Vary.flightplan", time.Now())

		s := routeserver.New(&routeserver.Config{
			Dir: dir, Plugin: plugin, Log: testutil.Log(t), Airports: airports,
			Open: browser.open, SimBriefOpened: func(departure, destination string) {
				told = append(told, departure+"-"+destination)
			},
		})

		for _, tc := range []struct {
			name string
			open func() error
			err  error
			want int
		}{
			{"the EFB app's", func() error {
				simbriefRequest(t, s, http.MethodPost, coui, file())

				return nil
			}, nil, 1},
			{"VATSIM's", func() error { return s.OpenVATSIMRoute("the tray", 0, "") }, nil, 1},
			{"not opened", func() error {
				return s.OpenSimBriefRoute("the tray", 0, "")
			}, errNoBrowser, 1},
			{"the tray's", func() error {
				return s.OpenSimBriefRoute("the tray", 0, "")
			}, nil, 2},
		} {
			time.Sleep(5 * time.Second)

			browser.mu.Lock()
			browser.err = tc.err
			browser.mu.Unlock()

			err := tc.open()
			if (err != nil) != (tc.err != nil) || len(told) != tc.want {
				t.Errorf("%s: %v, told %q", tc.name, err, told)
			}
		}

		// Karlovy Vary isn't among the airports, so its end is left out.
		if !slices.Equal(told, []string{"EDDP-", "EDDP-"}) {
			t.Errorf("told %q", told)
		}
	})
}
