package routeserver_test

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver/formopen"
	"github.com/saschagrunert/skydemon-connect/internal/simfixes"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// opener records the URLs opened, failing with err.
type opener struct {
	mu     sync.Mutex
	opened []string
	err    error
}

func (o *opener) open(u string) error {
	o.mu.Lock()
	defer o.mu.Unlock()

	o.opened = append(o.opened, u)

	return o.err
}

func (o *opener) count() int {
	o.mu.Lock()
	defer o.mu.Unlock()

	return len(o.opened)
}

func airports() []position.Airport {
	return []position.Airport{{Ident: "EDDP", Lat: 51.4239, Lon: 12.2364}}
}

// vatsimServer serves the Karlovy Vary route, with VATSIM's form, if
// withRoute.
func vatsimServer(
	t *testing.T,
	withRoute bool,
	browser *opener,
) (*routeserver.Server, *testutil.Buffer) {
	t.Helper()

	dir := t.TempDir()
	if withRoute {
		copyRoute(t, dir, "LeipzigHalle - Karlovy Vary.flightplan", time.Now())
	}

	var out testutil.Buffer

	cfg := routeserver.Config{Dir: dir, Plugin: plugin, Log: log.New(&out, "", 0)}
	if browser != nil {
		cfg.Airports, cfg.Open = airports, browser.open
	}

	return routeserver.New(&cfg), &out
}

// vatsimOpening is vatsimServer with the route, whose forms open by open,
// proven with token unless "".
func vatsimOpening(t *testing.T, open func(string) error, token string) *routeserver.Server {
	t.Helper()

	dir := t.TempDir()
	copyRoute(t, dir, "LeipzigHalle - Karlovy Vary.flightplan", time.Now())

	return routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: log.New(&testutil.Buffer{}, "", 0),
		Airports: airports, Open: open, Token: token,
	})
}

// request is a request to /vatsim.
func request(
	t *testing.T,
	s http.Handler,
	method, origin string,
	header map[string]string,
) *httptest.ResponseRecorder {
	t.Helper()

	return requestTo(t, s, "/vatsim", method, origin, header)
}

// requestTo is a request to path, on Addr.
func requestTo(
	t *testing.T,
	s http.Handler,
	path, method, origin string,
	header map[string]string,
) *httptest.ResponseRecorder {
	t.Helper()

	req := httptest.NewRequestWithContext(t.Context(), method,
		"http://"+routeserver.Addr+path, nil)
	req.Host = routeserver.Addr

	if origin != "" {
		req.Header.Set("Origin", origin)
	}

	for k, v := range header {
		req.Header.Set(k, v)
	}

	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)

	return rec
}

// file is the EFB app's header.
func file() map[string]string { return map[string]string{routeserver.FileHeader: "1"} }

var errNoBrowser = errors.New("no browser")

// A path of none is not found, whatever the origin, before the origin is
// checked: a web page probing for the server is neither logged as
// refused nor answered with the sim's headers.
func TestUnknownPathNotFound(t *testing.T) {
	t.Parallel()

	s, out := vatsimServer(t, true, &opener{})

	for _, origin := range []string{"https://example.com", coui} {
		rec := requestTo(t, s, "/nothing", http.MethodPost, origin, nil)
		if rec.Code != http.StatusNotFound ||
			rec.Header().Get("Access-Control-Allow-Origin") != "" {
			t.Errorf("%s: %d %v", origin, rec.Code, rec.Header())
		}
	}

	if strings.Contains(out.String(), "refused a request") {
		t.Errorf("log:\n%s", out.String())
	}
}

// The sim's pages may ask first, and are answered; a web page's preflight,
// and so its POST, is refused, as is a POST without the header.
func TestVATSIMRefused(t *testing.T) {
	t.Parallel()

	browser := &opener{}
	s, out := vatsimServer(t, true, browser)

	preflight := map[string]string{
		"Access-Control-Request-Method":  http.MethodPost,
		"Access-Control-Request-Headers": routeserver.FileHeader,
	}

	rec := request(t, s, http.MethodOptions, coui, preflight)
	if rec.Code != http.StatusNoContent ||
		rec.Header().Get("Access-Control-Allow-Origin") != coui ||
		rec.Header().Get("Access-Control-Allow-Headers") != routeserver.FileHeader ||
		rec.Header().Get("Access-Control-Allow-Methods") != http.MethodPost {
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
		{"another value", http.MethodPost, coui, map[string]string{routeserver.FileHeader: "yes"}, http.StatusForbidden},
		{"GET", http.MethodGet, coui, file(), http.StatusMethodNotAllowed},
	} {
		rec := request(t, s, tc.method, tc.origin, tc.header)

		allowed := rec.Header().Get("Access-Control-Allow-Origin")
		if rec.Code != tc.code || (tc.origin != coui && allowed != "") ||
			rec.Header().Get("Access-Control-Allow-Headers") != "" {
			t.Errorf("%s: %d %v", tc.name, rec.Code, rec.Header())
		}
	}

	if browser.count() != 0 {
		t.Errorf("opened %v", browser.opened)
	}

	if !strings.Contains(out.String(), `refused a request from "https://example.com"`) {
		t.Errorf("log:\n%s", out.String())
	}

	// Another host, e.g. a name a web page points at 127.0.0.1: nothing.
	req := httptest.NewRequestWithContext(
		t.Context(),
		http.MethodPost,
		"http://evil.example/vatsim",
		nil,
	)
	req.Header.Set(routeserver.FileHeader, "1")

	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)

	if rec.Code != http.StatusForbidden || browser.count() != 0 {
		t.Errorf("other host: %d", rec.Code)
	}
}

// Every POST, to each path, also while SkyDemon routes are off, needs
// the EFB app's header, or else is refused before it does anything, as
// one to a path added later would be.
func TestPostsNeedHeader(t *testing.T) {
	t.Parallel()

	for _, off := range []bool{false, true} {
		browser, made, imp, ans := &opener{}, &maker{}, &importer{}, &answerer{}
		switched, measured, own := &setupSwitch{on: true}, &keeper{}, &ownKeeper{}

		sim := &simWeather{wanted: true}

		s, _ := aircraftServerOf(t, &routeserver.Config{
			Airports: airports, Open: browser.open, Aircraft: made.make, Importer: imp.run,
			Answer: ans.answer, OpenPlan: imp.run, Setup: switched, Weather: sim, Off: off,
			Measured: measured.keep, Distances: own,
		})

		for _, path := range []string{
			routeserver.VATSIMPath, routeserver.SimBriefPath, routeserver.AircraftPath,
			routeserver.ChartsPath, routeserver.MeasuredPath, routeserver.DistancesPath,
			routeserver.ImportPath, routeserver.AnswerPath + "?ask=Q&replace=1",
			routeserver.OpenPath, routeserver.SetupPath + "?" + routeserver.SetupParam + "=0",
			routeserver.WeatherPath, routeserver.PickPath + "?route=1&revision=R",
			routeserver.AskPluginPath + "?do=setup",
		} {
			for _, header := range []map[string]string{nil, {routeserver.FileHeader: "0"}} {
				rec := requestTo(t, s, path, http.MethodPost, coui, header)
				if rec.Code != http.StatusForbidden {
					t.Errorf("off %v, %s %v: %d %s", off, path, header, rec.Code, rec.Body)
				}
			}
		}

		if browser.count() != 0 || made.count() != 0 || imp.count() != 0 || !switched.On() ||
			len(sim.taken()) != 0 || len(ans.answers) != 0 || len(measured.got) != 0 ||
			len(own.got) != 0 {
			t.Errorf("off %v: did something", off)
		}
	}
}

// Navigraph Charts opens from the sim with the newest route, its aerodromes by
// the sim's codes where it has them, else by their positions, which the log
// tells, as VATSIM's form does, whose few seconds aren't its own.
func TestChartsOpens(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		why      string
		airports []position.Airport
		told     bool
	}{
		{"both known", append(airports(), position.Airport{Ident: "LKKV", Lat: 50.203, Lon: 12.915}), false},
		{"its departure known", airports(), true},
	} {
		browser := &opener{}
		out := testutil.Buffer{}
		dir := t.TempDir()
		copyRoute(t, dir, "LeipzigHalle - Karlovy Vary.flightplan", time.Now())

		s := routeserver.New(&routeserver.Config{
			Dir: dir, Plugin: plugin, Log: log.New(&out, "", 0), Open: browser.open,
			Airports: func() []position.Airport { return tc.airports },
		})

		for _, path := range []string{routeserver.VATSIMPath, routeserver.ChartsPath} {
			rec := requestTo(t, s, path, http.MethodPost, coui, file())
			if rec.Code != http.StatusNoContent && path == routeserver.ChartsPath {
				t.Fatalf("%s: %s: %d %s", tc.why, path, rec.Code, rec.Body)
			}
		}

		opened := browser.opened[len(browser.opened)-1]

		u, err := url.Parse(opened)
		if err != nil || u.Host != "charts.navigraph.com" || u.Path != "/flights/import" ||
			!strings.HasPrefix(u.Query().Get("route"), "EDDP DCT ") {
			t.Errorf("%s: opened %s, %v", tc.why, opened, err)
		}

		if !strings.Contains(out.String(), "route: Navigraph Charts opened for the EFB\n") ||
			strings.Contains(out.String(), "Charts may not take") != tc.told {
			t.Errorf("%s: log:\n%s", tc.why, out.String())
		}
	}
}

// The form opens for the newest route, once per few seconds, from the sim
// and from a program without an origin.
func TestVATSIMOpens(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		browser := &opener{}
		s, _ := vatsimServer(t, true, browser)

		rec := request(t, s, http.MethodPost, coui, file())
		if rec.Code != http.StatusNoContent ||
			rec.Header().Get("Access-Control-Allow-Origin") != coui ||
			browser.count() != 1 ||
			!strings.HasPrefix(browser.opened[0], forms.FormURL+"?") ||
			!strings.Contains(browser.opened[0], "&raw=%28FPL-DEXXX-VG") ||
			!strings.Contains(browser.opened[0], "%0A-EDDP") {
			t.Fatalf("%d, opened %v", rec.Code, browser.opened)
		}

		if rec := request(
			t,
			s,
			http.MethodPost,
			"",
			file(),
		); rec.Code != http.StatusTooManyRequests ||
			browser.count() != 1 {
			t.Errorf("again: %d, opened %d", rec.Code, browser.count())
		}

		time.Sleep(5 * time.Second)

		if rec := request(t, s, http.MethodPost, "", file()); rec.Code != http.StatusNoContent ||
			browser.count() != 2 {
			t.Errorf("later: %d, opened %d", rec.Code, browser.count())
		}
	})
}

// The EFB's POST opens each form formopen's formsPerHour times an hour at most, as
// any MSFS package can send it: 429 then, until the first of them is an
// hour old; the tray's, the pilot's own, still open.
func TestFormsPerHour(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		browser := &opener{}
		s, _ := vatsimServer(t, true, browser)

		for i := range 20 {
			rec := request(t, s, http.MethodPost, coui, file())
			if rec.Code != http.StatusNoContent {
				t.Fatalf("open %d: %d", i+1, rec.Code)
			}

			time.Sleep(time.Minute)
		}

		rec := request(t, s, http.MethodPost, coui, file())
		if rec.Code != http.StatusTooManyRequests || browser.count() != 20 ||
			!strings.Contains(rec.Body.String(), "too often") {
			t.Errorf("21st: %d %q, opened %d", rec.Code, rec.Body.String(), browser.count())
		}

		err := s.OpenVATSIMRoute("the tray", 0, "")
		if err != nil || browser.count() != 21 {
			t.Errorf("the tray's: %v, opened %d", err, browser.count())
		}

		// SimBrief's is counted on its own.
		rec = requestTo(t, s, "/simbrief", http.MethodPost, coui, file())
		if rec.Code != http.StatusNoContent {
			t.Errorf("SimBrief's: %d", rec.Code)
		}

		time.Sleep(41 * time.Minute)

		if rec := request(t, s, http.MethodPost, coui, file()); rec.Code != http.StatusNoContent {
			t.Errorf("an hour after the first: %d", rec.Code)
		}
	})
}

// A program on this PC, which sends no origin, may open the form with the
// header, as a web page can't: its POSTs always carry one.
func TestVATSIMWithoutOrigin(t *testing.T) {
	t.Parallel()

	browser := &opener{}
	s, _ := vatsimServer(t, true, browser)

	if rec := request(t, s, http.MethodPost, "", nil); rec.Code != http.StatusForbidden ||
		browser.count() != 0 {
		t.Errorf("without the header: %d, opened %d", rec.Code, browser.count())
	}

	rec := request(t, s, http.MethodPost, "", file())
	if rec.Code != http.StatusNoContent || browser.count() != 1 ||
		rec.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Errorf("with the header: %d %v, opened %d", rec.Code, rec.Header(), browser.count())
	}
}

// The EFB's POST is answered also when the browser takes longer to start
// than an answer to /route may take, e.g. as Windows asks for an app, also
// when proven, as the answer is held back for its proof.
func TestVATSIMSlowBrowser(t *testing.T) {
	t.Parallel()

	for _, proven := range []bool{false, true} {
		path, proof := "/vatsim", ""

		if proven {
			path, proof = path+"?nonce="+nonce, token
		}

		s := vatsimOpening(t, func(string) error {
			time.Sleep(300 * time.Millisecond)

			return nil
		}, proof)
		routeserver.SetWriteTimeout(s, 50*time.Millisecond)

		addr, _, _ := serve(t, s)

		if code := post(t, addr, path); code != http.StatusNoContent {
			t.Errorf("proven %v: status %d", proven, code)
		}
	}
}

// Without a route, or without forms, nothing opens; a browser that
// doesn't open is logged, and the next tap tries again.
func TestVATSIMFails(t *testing.T) {
	t.Parallel()

	s, _ := vatsimServer(t, true, nil)
	if rec := request(t, s, http.MethodPost, coui, file()); rec.Code != http.StatusNotFound {
		t.Errorf("without forms: %d", rec.Code)
	}

	browser := &opener{}

	s, _ = vatsimServer(t, false, browser)
	if rec := request(t, s, http.MethodPost, coui, file()); rec.Code != http.StatusNotFound ||
		browser.count() != 0 {
		t.Errorf("without a route: %d", rec.Code)
	}

	_, err := s.VATSIM(time.Now())
	if !errors.Is(err, routeserver.ErrNoRoute) {
		t.Errorf("VATSIM: %v", err)
	}

	browser = &opener{err: errNoBrowser}
	s, out := vatsimServer(t, true, browser)

	for range 2 {
		rec := request(t, s, http.MethodPost, coui, file())
		if rec.Code != http.StatusInternalServerError {
			t.Errorf("failed open: %d", rec.Code)
		}
	}

	if browser.count() != 2 || !strings.Contains(out.String(), "no browser") {
		t.Errorf("opened %d, log:\n%s", browser.count(), out.String())
	}

	err = s.OpenVATSIMRoute("the tray", 0, "")
	if !errors.Is(err, formopen.ErrNotOpened) {
		t.Errorf("OpenVATSIMRoute: %v", err)
	}
}

// A route that can't be read, or has too many points for the form, says
// so, for the EFB and the tray: the EFB's answer names no file of one
// that can't be read, which the log has.
func TestVATSIMUnreadable(t *testing.T) {
	t.Parallel()

	// 140 points a minute apart.
	var legs strings.Builder
	for i := range 140 {
		fmt.Fprintf(&legs, `<RhumbLineRoute To="N%02d%02d00.00 E0110000.00" />`, 46+i/60, i%60)
	}

	for _, tc := range []struct {
		name, content, text string
		code                int
		err                 error
	}{
		{
			"Broken", "<Divelements", "the route saved last can't be read: see the log",
			http.StatusServiceUnavailable, routeserver.ErrUnreadable,
		},
		{
			"Long",
			`<DivelementsFlightPlanner><AircraftReference Registration="D-EXXX" />` +
				`<PrimaryRoute Start="N450000.00 E0110000.00">` + legs.String() + `</PrimaryRoute></DivelementsFlightPlanner>`,
			"Long: the route has too many points for VATSIM's form",
			http.StatusUnprocessableEntity,
			forms.ErrTooLong,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			browser := &opener{}
			dir := t.TempDir()

			err := os.WriteFile(
				filepath.Join(dir, tc.name+".flightplan"),
				[]byte(tc.content),
				0o600,
			)
			if err != nil {
				t.Fatal(err)
			}

			s := routeserver.New(
				&routeserver.Config{
					Dir:      dir,
					Plugin:   plugin,
					Log:      log.New(&testutil.Buffer{}, "", 0),
					Airports: airports,
					Open:     browser.open,
				},
			)

			rec := request(t, s, http.MethodPost, coui, file())
			if rec.Code != tc.code ||
				!strings.Contains(rec.Body.String(), tc.text) || browser.count() != 0 {
				t.Errorf("%d %q", rec.Code, rec.Body.String())
			}

			_, err = s.VATSIM(time.Now())
			if !errors.Is(err, tc.err) {
				t.Errorf("VATSIM: %v", err)
			}
		})
	}
}

// The newest route's file that can't be opened, whose error names it by
// its full path, with the Windows user name, isn't named to the EFB,
// whose answer goes to the plugins of any package: the tray's error and
// the log name it.
func TestVATSIMFileUnreadable(t *testing.T) {
	t.Parallel()

	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("needs a file that can't be read")
	}

	dir := t.TempDir()
	path := copyRoute(t, dir, "LeipzigHalle - Karlovy Vary.flightplan", time.Now())

	err := os.Chmod(path, 0)
	if err != nil {
		t.Fatal(err)
	}

	browser := &opener{}
	l, out := testutil.Logger()
	s := routeserver.New(&routeserver.Config{
		Dir: dir, Plugin: plugin, Log: l, Airports: airports, Open: browser.open,
	})

	rec := request(t, s, http.MethodPost, coui, file())
	if rec.Code != http.StatusServiceUnavailable || strings.Contains(rec.Body.String(), dir) ||
		strings.TrimSpace(rec.Body.String()) != "the route saved last can't be read: see the log" ||
		browser.count() != 0 {
		t.Errorf("%d %q", rec.Code, rec.Body.String())
	}

	_, err = s.VATSIM(time.Now())
	if !errors.Is(err, routeserver.ErrUnreadable) || !errors.Is(err, fs.ErrPermission) {
		t.Errorf("VATSIM: %v", err)
	}

	if !strings.Contains(out.String(), path) {
		t.Errorf("log:\n%s", out.String())
	}
}

// While one request opens the form, another is told so; one that failed
// doesn't hold off the next.
func TestVATSIMBeingOpened(t *testing.T) {
	t.Parallel()

	started, release := make(chan struct{}), make(chan struct{})
	browser := &opener{}

	// The first opening fails, the next works.
	var failed atomic.Bool

	s := vatsimOpening(t, func(u string) error {
		if failed.Swap(true) {
			return browser.open(u)
		}

		close(started)
		<-release

		return errNoBrowser
	}, "")

	done := make(chan error)

	go func() { done <- s.OpenVATSIMRoute("the tray", 0, "") }()

	<-started

	err := s.OpenVATSIMRoute("the EFB", 0, "")
	if !errors.Is(err, formopen.ErrBeingOpened) {
		t.Errorf("while opening: %v", err)
	}

	close(release)

	err = <-done
	if !errors.Is(err, formopen.ErrNotOpened) {
		t.Errorf("first: %v", err)
	}

	err = s.OpenVATSIMRoute("the EFB", 0, "")
	if err != nil || browser.count() != 1 {
		t.Errorf("after the failure: %v, opened %d", err, browser.count())
	}
}

// Within a few seconds the form opens again only for another route.
func TestVATSIMAnotherRoute(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	now := time.Now()
	copyRoute(t, dir, "LeipzigHalle - Karlovy Vary.flightplan", now.Add(-time.Minute))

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

	err := s.OpenVATSIMRoute("the tray", 0, "")
	if err != nil {
		t.Fatal(err)
	}

	err = s.OpenVATSIMRoute("the tray", 0, "")
	if !errors.Is(err, formopen.ErrJustOpened) {
		t.Errorf("same route: %v", err)
	}

	copyRoute(t, dir, "Padova - TrevisoS.Angelo.flightplan", now)

	err = s.OpenVATSIMRoute("the tray", 0, "")
	if err != nil || browser.count() != 2 {
		t.Errorf("another route: %v, opened %d", err, browser.count())
	}
}

// Within a few seconds the form opens again for the same route with
// another aircraft, e.g. its registration corrected in SkyDemon.
func TestVATSIMAnotherAircraft(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	now := time.Now()
	path := copyRoute(t, dir, "LeipzigHalle - Karlovy Vary.flightplan", now.Add(-time.Minute))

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

	err := s.OpenVATSIMRoute("the EFB", 0, "")
	if err != nil {
		t.Fatal(err)
	}

	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}

	if !strings.Contains(string(b), "D-EXXX") {
		t.Fatal("no registration D-EXXX in the route")
	}

	err = os.WriteFile(path, []byte(strings.ReplaceAll(string(b), "D-EXXX", "D-EYYY")), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	err = os.Chtimes(path, now, now)
	if err != nil {
		t.Fatal(err)
	}

	err = s.OpenVATSIMRoute("the EFB", 0, "")
	if err != nil || browser.count() != 2 || !strings.Contains(browser.opened[1], "FPL-DEYYY") {
		t.Errorf("another registration: %v, opened %v", err, browser.opened)
	}

	err = s.OpenVATSIMRoute("the EFB", 0, "")
	if !errors.Is(err, formopen.ErrJustOpened) {
		t.Errorf("same form: %v", err)
	}
}

// bonnNames are openAIP's names of the Bonn-Hangelar round's 8 points:
// Bonn-Hangelar's and the Noervenich VOR's with their codes, a reporting
// point's and Dueren-Huertgenwald's, a strip without an ICAO code, with
// idents made up from the names, which are no codes.
func bonnNames(n int) []route.Name {
	names := make([]route.Name, n)
	names[1] = route.Name{Name: "BONN-HANGELAR", Ident: "EDKB", Code: "EDKB"}
	names[3] = route.Name{Name: "ECHO (EDKB)", Ident: "E", Code: ""}
	names[5] = route.Name{Name: "DUEREN-HUERTGENWALD", Ident: "DUERE", Code: ""}
	names[6] = route.Name{Name: "NOERVENICH", Ident: "NVO", Code: "NVO"}

	return names
}

// keptBonnNamer names from what it keeps only, bonnNames with the start's
// code, EDKA, and fails t when asked to name otherwise.
func keptBonnNamer(t *testing.T) *keptNamer {
	t.Helper()

	return &keptNamer{
		names: func(_, _ context.Context, _ []route.Point) ([]route.Name, time.Duration) {
			t.Error("named, not kept")

			return nil, 0
		},
		kept: func(points []route.Point) []route.Name {
			names := bonnNames(len(points))
			names[0].Code = "EDKA"

			return names
		},
	}
}

// formRoute is the route field of a form's URL, the last, of letters,
// digits and spaces as +.
func formRoute(t *testing.T, form string) string {
	t.Helper()

	_, field, ok := strings.Cut(form, "&route=")
	if !ok || strings.Contains(field, "&") {
		t.Fatalf("no route last in %s", form)
	}

	return strings.ReplaceAll(field, "+", " ")
}

// The form's route names a point by the code openAIP gave, an airport's
// ICAO code or a navaid's identifier, once the names came, and as
// coordinates before, without a name, or with an ident made up. The
// codes make it another form: it opens again within a few seconds.
func TestVATSIMCodes(t *testing.T) {
	t.Parallel()

	bonnAirports := func() []position.Airport {
		return []position.Airport{{Ident: "EDDK", Lat: 50.8659, Lon: 7.1427}}
	}
	coords := "DCT 5046N00710E DCT 5034N00710E DCT 5037N00645E DCT 5041N00636E" +
		" DCT 5042N00625E DCT 5049N00638E"
	codes := "DCT EDKB DCT 5034N00710E DCT 5037N00645E DCT 5041N00636E" +
		" DCT 5042N00625E DCT NVO"

	// Without a namer, e.g. without openAIP's key: coordinates, the form
	// as vatsim makes it without codes.
	dir := t.TempDir()
	copyRoute(t, dir, "Bonn-Hangelar round.flightplan", time.Now())

	browser := &opener{}
	plain := routeserver.New(
		&routeserver.Config{
			Dir:      dir,
			Plugin:   plugin,
			Log:      log.New(&testutil.Buffer{}, "", 0),
			Airports: bonnAirports,
			Open:     browser.open,
		},
	)

	err := plain.OpenVATSIMRoute("the tray", 0, "")
	if err != nil || browser.count() != 1 || formRoute(t, browser.opened[0]) != coords {
		t.Fatalf("without names: %v, opened %v", err, browser.opened)
	}

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		copyRoute(t, dir, "Bonn-Hangelar round.flightplan", time.Now())

		browser := &opener{}

		release := make(chan struct{})

		s := startNaming(
			t,
			&routeserver.Config{
				Dir:      dir,
				Plugin:   plugin,
				Log:      log.New(&testutil.Buffer{}, "", 0),
				Airports: bonnAirports,
				Open:     browser.open,
			},
			func(
				_, ctx context.Context,
				points []route.Point,
			) ([]route.Name, time.Duration) {
				select {
				case <-release:
				case <-ctx.Done():
					return nil, 0
				}

				return bonnNames(len(points)), 0
			},
		)

		err := s.OpenVATSIMRoute("the tray", 0, "")
		if err != nil || browser.count() != 1 || formRoute(t, browser.opened[0]) != coords {
			t.Fatalf("before the names: %v, opened %v", err, browser.opened)
		}

		close(release)
		synctest.Wait()

		err = s.OpenVATSIMRoute("the tray", 0, "")
		if err != nil || browser.count() != 2 || formRoute(t, browser.opened[1]) != codes {
			t.Fatalf("with the names: %v, opened %v", err, browser.opened)
		}

		form, err := s.VATSIM(time.Now())
		if err != nil || formRoute(t, form) != codes {
			t.Errorf("VATSIM: %v, %s", err, form)
		}

		err = s.OpenVATSIMRoute("the tray", 0, "")
		if !errors.Is(err, formopen.ErrJustOpened) || browser.count() != 2 {
			t.Errorf("same form: %v, opened %d", err, browser.count())
		}
	})
}

// Names the namer has kept, e.g. on disk, are in the form from the first
// tap on, right after the route was saved, before any naming: each of
// VATSIM and OpenVATSIMRoute as the first call to a server.
func TestVATSIMKeptCodes(t *testing.T) {
	t.Parallel()

	codes := "DCT EDKB DCT 5034N00710E DCT 5037N00645E DCT 5041N00636E" +
		" DCT 5042N00625E DCT NVO"

	for _, tc := range []struct {
		name string
		form func(s *routeserver.Server, browser *opener) (string, error)
	}{
		{"VATSIM", func(s *routeserver.Server, _ *opener) (string, error) {
			return s.VATSIM(time.Now())
		}},
		{"OpenVATSIMRoute", func(s *routeserver.Server, browser *opener) (string, error) {
			err := s.OpenVATSIMRoute("the EFB", 0, "")
			if err != nil || browser.count() != 1 {
				return "", fmt.Errorf("opened %d: %w", browser.count(), err)
			}

			return browser.opened[0], nil
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			dir := t.TempDir()
			copyRoute(t, dir, "Bonn-Hangelar round.flightplan", time.Now())

			browser := &opener{}
			s := routeserver.New(
				&routeserver.Config{
					Dir:      dir,
					Plugin:   plugin,
					Log:      log.New(&testutil.Buffer{}, "", 0),
					Airports: airports,
					Open:     browser.open,
					Namers:   []route.Namer{keptBonnNamer(t)},
				},
			)

			form, err := tc.form(s, browser)
			if err != nil || formRoute(t, form) != codes || !strings.Contains(form, "%0A-EDKA") {
				t.Errorf("%v, %s", err, form)
			}
		})
	}
}

// A request declaring a body, or sending one in chunks, gets 400 at once
// and the connection closed, without waiting for the body: one never sent
// would otherwise hold the connection, with no read timeout.
func TestBodyRefused(t *testing.T) {
	t.Parallel()

	s := vatsimOpening(t, func(string) error { return nil }, "")

	addr, _, _ := serve(t, s)
	ctx := t.Context()

	for _, body := range []string{"Content-Length: 10", "Transfer-Encoding: chunked"} {
		c, err := (&net.Dialer{}).DialContext(ctx, "tcp", addr)
		if err != nil {
			t.Fatal(err)
		}

		_ = c.SetDeadline(time.Now().Add(5 * time.Second))

		_, err = fmt.Fprintf(c, "POST /vatsim HTTP/1.1\r\nHost: %s\r\n%s: 1\r\n%s\r\n\r\n",
			addr, routeserver.FileHeader, body)
		if err != nil {
			t.Fatal(err)
		}

		// The answer, then EOF: the connection is closed, the body not
		// waited for.
		got, err := io.ReadAll(c)
		_ = c.Close()

		if err != nil || !strings.HasPrefix(string(got), "HTTP/1.1 400 ") {
			t.Errorf("%s: %q, %v", body, got, err)
		}
	}
}

// Without SkyDemon's folder no form opens, as this PC's trouble, not the
// route's: 503, with why, short for the EFB app; the log has the folder.
func TestVATSIMNoFolder(t *testing.T) {
	t.Parallel()

	browser := &opener{}
	l, out := testutil.Logger()
	missing := filepath.Join(t.TempDir(), "missing")
	s := routeserver.New(
		&routeserver.Config{
			Dir:      missing,
			Plugin:   plugin,
			Log:      l,
			Airports: airports,
			Open:     browser.open,
		},
	)

	// The log names the folder; the call failing is the OS's to name,
	// e.g. stat, or GetFileAttributesEx on Windows.
	rec := request(t, s, http.MethodPost, coui, file())
	if rec.Code != http.StatusServiceUnavailable || browser.count() != 0 ||
		rec.Body.String() != "SkyDemon's Routes folder not found\n" ||
		!strings.Contains(out.String(), "route: SkyDemon's Routes folder: ") ||
		!strings.Contains(out.String(), missing) {
		t.Errorf("%d %q, log:\n%s", rec.Code, rec.Body.String(), out)
	}
}

// A form being opened for longer than formopen.OpeningFor, as by a browser that
// never came up, holds up the next request no more; the one before, done
// late, then leaves the state to the one opening it now.
func TestBeingOpenedStale(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		release := []chan struct{}{make(chan struct{}), make(chan struct{})}

		var calls atomic.Int32

		s := vatsimOpening(t, func(string) error {
			if n := calls.Add(1); n <= 2 {
				<-release[n-1]
			}

			return nil
		}, "")

		first, second := make(chan error), make(chan error)

		go func() { first <- s.OpenVATSIMRoute("the tray", 0, "") }()

		synctest.Wait()

		err := s.OpenVATSIMRoute("the EFB", 0, "")
		if !errors.Is(err, formopen.ErrBeingOpened) {
			t.Errorf("while it opens: %v", err)
		}

		time.Sleep(2 * time.Minute)

		go func() { second <- s.OpenVATSIMRoute("the EFB", 0, "") }()

		synctest.Wait()

		if calls.Load() != 2 {
			t.Errorf("after 2 minutes: opened %d", calls.Load())
		}

		// The first, done late, doesn't end the second's opening.
		close(release[0])

		err = <-first
		if err != nil {
			t.Error(err)
		}

		err = s.OpenVATSIMRoute("the EFB", 0, "")
		if !errors.Is(err, formopen.ErrBeingOpened) {
			t.Errorf("while the second opens: %v", err)
		}

		close(release[1])

		err = <-second
		if err != nil {
			t.Error(err)
		}

		err = s.OpenVATSIMRoute("the EFB", 0, "")
		if !errors.Is(err, formopen.ErrJustOpened) {
			t.Errorf("just opened: %v", err)
		}
	})
}

// A point the sim's waypoint or VOR names goes in the form's route by
// its ident where that is an ICAO code, as an IFR waypoint's five
// letters: the sim's namer answers at once, also without its lists
// whole, and the names go with the route.
func TestVATSIMSimCodes(t *testing.T) {
	t.Parallel()

	fix := func(kind simfixes.Kind, id string, lat, lon float64) simfixes.Fix {
		f, ok := simfixes.New(kind, id, "XX", lat+testutil.MetresNorth(10), lon)
		if !ok {
			t.Fatalf("no fix %s", id)
		}

		return f
	}

	l := log.New(&testutil.Buffer{}, "", 0)
	store := simfixes.NewStore("", l)
	// On the reporting points that are the route's third to fifth points,
	// and on its radio aid.
	store.SetFor(store.Session(), simfixes.Waypoint, []simfixes.Fix{
		fix(simfixes.Waypoint, "TESTA", 50+33/60.0+38/3600.0, 7+10/60.0+29/3600.0),
		fix(simfixes.Waypoint, "TS12A", 50+36/60.0+30/3600.0, 6+45/60.0+9.2/3600.0),
		fix(simfixes.Waypoint, "VP205", 50+40/60.0+50/3600.0, 6+35/60.0+47/3600.0),
	})
	store.SetFor(store.Session(), simfixes.VOR, []simfixes.Fix{
		fix(simfixes.VOR, "TSU", 50+49/60.0+21.6/3600.0, 6+38/60.0+11.5/3600.0),
	})

	n := simfixes.NewNamer(store, nil, l)

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		copyRoute(t, dir, "Bonn-Hangelar round.flightplan", time.Now())

		browser := &opener{}
		s := routeserver.New(
			&routeserver.Config{
				Dir:      dir,
				Plugin:   plugin,
				Log:      l,
				Airports: func() []position.Airport { return nil },
				Open:     browser.open,
				Namers:   []route.Namer{n},
			},
		)

		startNamer(t, s)

		_ = get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui)

		synctest.Wait()

		r := decode(t, get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui))
		if r.Points[2].Ident != "TESTA" || r.Points[2].NameFrom != route.FromSim ||
			r.Points[3].Ident != "TS12A" || r.Points[6].Ident != "TSU" {
			t.Errorf("points %+v", r.Points)
		}

		form, err := s.VATSIM(time.Now())

		want := "DCT 5046N00710E DCT TESTA DCT 5037N00645E DCT 5041N00636E" +
			" DCT 5042N00625E DCT TSU"
		if err != nil || formRoute(t, form) != want {
			t.Errorf("VATSIM: %v, %s", err, formRoute(t, form))
		}

		// SimBrief knows a reporting point for VFR by its number, too.
		form, err = s.SimBrief(time.Now())
		if got := formRoute(t, form); err != nil || !strings.Contains(got, " DCT VP205 DCT ") ||
			strings.Contains(got, "TS12A") {
			t.Errorf("SimBrief: %v, %s", err, got)
		}
	})
}

// Without the sim's lists and without MSFS, the sim's namer answers at
// once without names: the route counts as named, so that the GTN's user
// waypoints don't wait for it.
func TestSimNamerAnswersWithoutLists(t *testing.T) {
	t.Parallel()

	l := log.New(&testutil.Buffer{}, "", 0)
	n := simfixes.NewNamer(simfixes.NewStore("", l), func() bool { return false }, l)

	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		copyRoute(t, dir, "Bonn-Hangelar round.flightplan", time.Now())

		s := routeserver.New(
			&routeserver.Config{Dir: dir, Plugin: plugin, Log: l, Namers: []route.Namer{n}},
		)
		startNamer(t, s)

		_ = get(t, s, routeserver.Addr, "/route?plugin="+plugin, coui)

		synctest.Wait()

		ctx, cancel := context.WithCancel(t.Context())

		var named, called bool

		s.Watch(ctx, time.Second, func() bool { return true },
			func(_ *route.Route, all bool, _ []*route.Route) {
				named, called = all, true

				cancel()
			})

		if !called || !named {
			t.Errorf("called %v, named %v", called, named)
		}
	})
}
