package routeserver_test

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/vatsim"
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

	s := routeserver.New(dir, plugin, log.New(&out, "", 0))
	if browser != nil {
		s.SetVATSIM(airports, browser.open)
	}

	return s, &out
}

func request(
	t *testing.T,
	s http.Handler,
	method, origin string,
	header map[string]string,
) *httptest.ResponseRecorder {
	t.Helper()

	req := httptest.NewRequestWithContext(t.Context(), method,
		"http://"+routeserver.Addr+"/vatsim", nil)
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

// The form opens for the newest route, once per few seconds, from the sim
// and from a program without an origin.
func TestVATSIMOpens(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		browser := &opener{}
		s, out := vatsimServer(t, true, browser)

		rec := request(t, s, http.MethodPost, coui, file())
		if rec.Code != http.StatusNoContent ||
			rec.Header().Get("Access-Control-Allow-Origin") != coui ||
			browser.count() != 1 ||
			!strings.HasPrefix(browser.opened[0], vatsim.FormURL+"?") ||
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

		if !strings.Contains(out.String(), "VATSIM's flight plan form opened") {
			t.Errorf("log:\n%s", out.String())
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
// than an answer to /route may take, e.g. as Windows asks for an app.
func TestVATSIMSlowBrowser(t *testing.T) {
	t.Parallel()

	// A free port: the server needs one it can name.
	lc := net.ListenConfig{}

	l, err := lc.Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}

	addr := l.Addr().String()
	_ = l.Close()

	s, _ := vatsimServer(t, true, nil)
	routeserver.SetWriteTimeout(s, 50*time.Millisecond)
	s.SetVATSIM(airports, func(string) error {
		time.Sleep(300 * time.Millisecond)

		return nil
	})

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()

	done := make(chan error, 1)

	go func() { done <- s.RunOn(ctx, addr) }()

	var resp *http.Response

	for range 50 {
		url := "http://" + addr + "/vatsim"
		req, _ := http.NewRequestWithContext(ctx, http.MethodPost, url, http.NoBody)
		req.Header.Set(routeserver.FileHeader, "1")

		resp, err = http.DefaultClient.Do(req)
		if err == nil {
			break
		}

		select {
		case err := <-done:
			t.Skipf("port taken meanwhile: %v", err)
		case <-time.After(20 * time.Millisecond):
		}
	}

	if err != nil {
		t.Fatal(err)
	}

	_ = resp.Body.Close()

	if resp.StatusCode != http.StatusNoContent {
		t.Errorf("status %d", resp.StatusCode)
	}
}

// Without a route, or without SetVATSIM, nothing opens; a browser that
// doesn't open is logged, and the next tap tries again.
func TestVATSIMFails(t *testing.T) {
	t.Parallel()

	s, _ := vatsimServer(t, true, nil)
	if rec := request(t, s, http.MethodPost, coui, file()); rec.Code != http.StatusNotFound {
		t.Errorf("without SetVATSIM: %d", rec.Code)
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

	err = s.OpenVATSIM("the tray")
	if !errors.Is(err, routeserver.ErrNotOpened) {
		t.Errorf("OpenVATSIM: %v", err)
	}
}

// A route that can't be read, or has too many points for the form, says
// so, for the EFB and the tray.
func TestVATSIMUnreadable(t *testing.T) {
	t.Parallel()

	// 140 points a minute apart.
	var legs strings.Builder
	for i := range 140 {
		fmt.Fprintf(&legs, `<RhumbLineRoute To="N%02d%02d00.00 E0110000.00" />`, 46+i/60, i%60)
	}

	for _, tc := range []struct {
		name, content, text string
		err                 error
	}{
		{"Broken", "<Divelements", "the newest route can't be read: Broken.flightplan", routeserver.ErrUnreadable},
		{
			"Long",
			`<DivelementsFlightPlanner><AircraftReference Registration="D-EXXX" />` +
				`<PrimaryRoute Start="N450000.00 E0110000.00">` + legs.String() + `</PrimaryRoute></DivelementsFlightPlanner>`,
			"Long: the route has too many points for VATSIM's form",
			vatsim.ErrTooLong,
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

			s := routeserver.New(dir, plugin, log.New(&testutil.Buffer{}, "", 0))
			s.SetVATSIM(airports, browser.open)

			rec := request(t, s, http.MethodPost, coui, file())
			if rec.Code != http.StatusUnprocessableEntity ||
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

// While one request opens the form, another is told so; one that failed
// doesn't hold off the next.
func TestVATSIMBeingOpened(t *testing.T) {
	t.Parallel()

	started, release := make(chan struct{}), make(chan struct{})
	s, _ := vatsimServer(t, true, nil)
	s.SetVATSIM(airports, func(string) error {
		close(started)
		<-release

		return errNoBrowser
	})

	done := make(chan error)

	go func() { done <- s.OpenVATSIM("the tray") }()

	<-started

	err := s.OpenVATSIM("the EFB")
	if !errors.Is(err, routeserver.ErrBeingOpened) {
		t.Errorf("while opening: %v", err)
	}

	close(release)

	err = <-done
	if !errors.Is(err, routeserver.ErrNotOpened) {
		t.Errorf("first: %v", err)
	}

	browser := &opener{}
	s.SetVATSIM(airports, browser.open)

	err = s.OpenVATSIM("the EFB")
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
	s := routeserver.New(dir, plugin, log.New(&testutil.Buffer{}, "", 0))
	s.SetVATSIM(airports, browser.open)

	err := s.OpenVATSIM("the tray")
	if err != nil {
		t.Fatal(err)
	}

	err = s.OpenVATSIM("the tray")
	if !errors.Is(err, routeserver.ErrJustOpened) {
		t.Errorf("same route: %v", err)
	}

	copyRoute(t, dir, "Padova - TrevisoS.Angelo.flightplan", now)

	err = s.OpenVATSIM("the tray")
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
	s := routeserver.New(dir, plugin, log.New(&testutil.Buffer{}, "", 0))
	s.SetVATSIM(airports, browser.open)

	err := s.OpenVATSIM("the EFB")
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

	err = s.OpenVATSIM("the EFB")
	if err != nil || browser.count() != 2 || !strings.Contains(browser.opened[1], "FPL-DEYYY") {
		t.Errorf("another registration: %v, opened %v", err, browser.opened)
	}

	err = s.OpenVATSIM("the EFB")
	if !errors.Is(err, routeserver.ErrJustOpened) {
		t.Errorf("same form: %v", err)
	}
}

// A request declaring a body, or sending one in chunks, gets 400 at once
// and the connection closed, without waiting for the body: one never sent
// would otherwise hold the connection, with no read timeout.
func TestBodyRefused(t *testing.T) {
	t.Parallel()

	lc := net.ListenConfig{}

	l, err := lc.Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}

	addr := l.Addr().String()
	_ = l.Close()

	s, _ := vatsimServer(t, true, nil)
	s.SetVATSIM(airports, func(string) error { return nil })

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()

	done := make(chan error, 1)

	go func() { done <- s.RunOn(ctx, addr) }()

	for _, body := range []string{"Content-Length: 10", "Transfer-Encoding: chunked"} {
		var (
			c   net.Conn
			err error
		)

		for range 50 {
			c, err = (&net.Dialer{}).DialContext(ctx, "tcp", addr)
			if err == nil {
				break
			}

			select {
			case err := <-done:
				t.Skipf("port taken meanwhile: %v", err)
			case <-time.After(20 * time.Millisecond):
			}
		}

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
