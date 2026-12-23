package routeserver_test

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/aircraft"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver/pace"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// simJSON is a made-up aircraft as the EFB app sends it.
const simJSON = `{"title":"Test Trainer","atcId":"D-EXXX","atcModel":"C172",` +
	`"emptyLbs":1680,"maxGrossLbs":2550,"engineType":0,"fuelLbsPerGal":6,` +
	`"unusableGal":0,"tanks":[{"name":"Left main tank","gal":28}],` +
	`"stations":[{"name":"Pilot","lbs":170}],"climbKt":74,"cruiseKt":120,` +
	`"cruiseAltFt":6000,"fuelFlowPph":51}`

// maker is an AircraftMaker that records the aircraft it got, answering
// err, or else a result of the file "made.aircraft"; block holds it until
// closed, if not nil.
type maker struct {
	mu    sync.Mutex
	got   []*aircraft.Sim
	err   error
	block chan struct{}
}

func (m *maker) make(ctx context.Context, s *aircraft.Sim) (*aircraft.Result, error) {
	m.mu.Lock()
	m.got = append(m.got, s)
	block := m.block
	m.mu.Unlock()

	if block != nil {
		select {
		case <-block:
		case <-ctx.Done():
			return nil, fmt.Errorf("make: %w", ctx.Err())
		}
	}

	if m.err != nil {
		return nil, m.err
	}

	return &aircraft.Result{File: "made.aircraft", Folder: "folder", FromSim: []string{"name"}}, nil
}

func (m *maker) count() int {
	m.mu.Lock()
	defer m.mu.Unlock()

	return len(m.got)
}

// aircraftServer serves no route, with m making aircraft, unless nil.
func aircraftServer(t *testing.T, fake *maker) (*routeserver.Server, *testutil.Buffer) {
	t.Helper()

	var made routeserver.AircraftMaker
	if fake != nil {
		made = fake.make
	}

	return aircraftServerOf(t, &routeserver.Config{Aircraft: made})
}

// aircraftServerOf is aircraftServer of cfg, in a folder of its own, for
// the plugin, logging to the buffer returned.
func aircraftServerOf(
	t *testing.T,
	cfg *routeserver.Config,
) (*routeserver.Server, *testutil.Buffer) {
	t.Helper()

	var out testutil.Buffer

	cfg.Dir, cfg.Plugin, cfg.Log = t.TempDir(), plugin, log.New(&out, "", 0)

	return routeserver.New(cfg), &out
}

// postAircraft is a request of method to AircraftPath with body, from
// origin, with header.
func postAircraft(
	t *testing.T,
	s http.Handler,
	method, origin, body string,
	header map[string]string,
) *httptest.ResponseRecorder {
	t.Helper()

	return postBody(t, s, routeserver.AircraftPath, method, origin, body, header)
}

// postBody is postAircraft to path.
func postBody(
	t *testing.T,
	s http.Handler,
	path, method, origin, body string,
	header map[string]string,
) *httptest.ResponseRecorder {
	t.Helper()

	req := httptest.NewRequestWithContext(t.Context(), method,
		"http://"+routeserver.Addr+path, strings.NewReader(body))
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

// The EFB app's POST makes the aircraft its body tells, checked, and gets
// what was made as JSON, which the app may read.
func TestAircraftMade(t *testing.T) {
	t.Parallel()

	fake := &maker{}
	s, _ := aircraftServer(t, fake)

	rec := postAircraft(t, s, http.MethodPost, coui, simJSON, file())

	var r aircraft.Result

	err := json.Unmarshal(rec.Body.Bytes(), &r)
	if rec.Code != http.StatusOK || err != nil || r.File != "made.aircraft" ||
		rec.Header().Get("Content-Type") != "application/json" ||
		rec.Header().Get("Access-Control-Allow-Origin") != coui || fake.count() != 1 ||
		fake.got[0].ATCID != "D-EXXX" || fake.got[0].Stations[0].Name != "Pilot" {
		t.Fatalf("%d %v %s, %v", rec.Code, rec.Header(), rec.Body, err)
	}
}

// Only the sim's pages, with the header, may make one: a web page's
// preflight and POST are refused, as are a POST without the header and
// another method; without a maker, there is nothing to make.
func TestAircraftRefused(t *testing.T) {
	t.Parallel()

	fake := &maker{}
	s, out := aircraftServer(t, fake)

	preflight := map[string]string{
		"Access-Control-Request-Method":  http.MethodPost,
		"Access-Control-Request-Headers": routeserver.FileHeader,
	}

	rec := postAircraft(t, s, http.MethodOptions, coui, "", preflight)
	if rec.Code != http.StatusNoContent ||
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
		{"without the header", http.MethodPost, coui, nil, http.StatusForbidden},
		{"GET", http.MethodGet, coui, file(), http.StatusBadRequest},
		{"PUT", http.MethodPut, coui, file(), http.StatusBadRequest},
	} {
		body := simJSON
		if tc.method == http.MethodOptions {
			body = ""
		}

		rec := postAircraft(t, s, tc.method, tc.origin, body, tc.header)
		if rec.Code != tc.code {
			t.Errorf("%s: %d %s", tc.name, rec.Code, rec.Body)
		}
	}

	// A body for any other request, e.g. to /vatsim, is still refused.
	req := httptest.NewRequestWithContext(t.Context(), http.MethodPost,
		"http://"+routeserver.Addr+routeserver.VATSIMPath, strings.NewReader(simJSON))
	req.Host = routeserver.Addr
	req.Header.Set(routeserver.FileHeader, "1")

	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Errorf("body to /vatsim: %d", rec.Code)
	}

	if fake.count() != 0 ||
		!strings.Contains(out.String(), `refused a request from "https://example.com"`) {
		t.Errorf("made %d, log:\n%s", fake.count(), out.String())
	}

	s, _ = aircraftServer(t, nil)
	if rec := postAircraft(
		t,
		s,
		http.MethodPost,
		coui,
		simJSON,
		file(),
	); rec.Code != http.StatusNotFound {
		t.Errorf("without a maker: %d", rec.Code)
	}
}

// A body that isn't an aircraft the sim could have, or is too long, is
// refused with why, and logged.
func TestAircraftInvalid(t *testing.T) {
	t.Parallel()

	fake := &maker{}
	s, out := aircraftServer(t, fake)

	for _, tc := range []struct {
		name, body string
		code       int
		want       string
	}{
		{
			"no registration", strings.Replace(simJSON, "D-EXXX", "", 1), http.StatusUnprocessableEntity,
			"the sim gives no registration (ATC ID)",
		},
		{"not JSON", "{", http.StatusUnprocessableEntity, "the request isn't the EFB app's"},
		{"empty", "", http.StatusUnprocessableEntity, "the request isn't the EFB app's"},
		{
			"too long", simJSON + strings.Repeat(" ", aircraft.MaxRequest), http.StatusBadRequest,
			"the request can't be read",
		},
	} {
		rec := postAircraft(t, s, http.MethodPost, coui, tc.body, file())
		if rec.Code != tc.code || !strings.Contains(rec.Body.String(), tc.want) {
			t.Errorf("%s: %d %s", tc.name, rec.Code, rec.Body)
		}
	}

	if fake.count() != 0 ||
		!strings.Contains(out.String(), "route: aircraft: the sim gives no registration") {
		t.Errorf("made %d, log:\n%s", fake.count(), out.String())
	}
}

// One is made at a time, and the same aircraft once per few seconds: a
// second tap makes nothing; another aircraft, or one that failed, may.
func TestAircraftOnce(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &maker{}
		s, _ := aircraftServer(t, fake)

		if rec := postAircraft(
			t,
			s,
			http.MethodPost,
			coui,
			simJSON,
			file(),
		); rec.Code != http.StatusOK {
			t.Fatalf("first: %d", rec.Code)
		}

		rec := postAircraft(t, s, http.MethodPost, coui, simJSON, file())
		if rec.Code != http.StatusTooManyRequests || strings.TrimSpace(rec.Body.String()) !=
			routeserver.ErrJustCreated.Error() || fake.count() != 1 {
			t.Errorf("again: %d %s", rec.Code, rec.Body)
		}

		// Another aircraft only after a moment.
		other := strings.Replace(simJSON, `"lbs":170`, `"lbs":180`, 1)

		rec = postAircraft(t, s, http.MethodPost, coui, other, file())
		if rec.Code != http.StatusTooManyRequests || strings.TrimSpace(rec.Body.String()) !=
			pace.ErrTooSoon.Error() {
			t.Errorf("another at once: %d %s", rec.Code, rec.Body)
		}

		time.Sleep(time.Second)

		if rec := postAircraft(t, s, http.MethodPost, coui, other, file()); rec.Code !=
			http.StatusTooManyRequests {
			t.Errorf("another a second later: %d", rec.Code)
		}

		time.Sleep(time.Second)

		if rec := postAircraft(
			t,
			s,
			http.MethodPost,
			coui,
			other,
			file(),
		); rec.Code != http.StatusOK {
			t.Errorf("another: %d", rec.Code)
		}

		// The first again, made 4 s ago, though another came between.
		time.Sleep(2 * time.Second)

		rec = postAircraft(t, s, http.MethodPost, coui, simJSON, file())
		if rec.Code != http.StatusTooManyRequests || strings.TrimSpace(rec.Body.String()) !=
			routeserver.ErrJustCreated.Error() {
			t.Errorf("the first again: %d %s", rec.Code, rec.Body)
		}

		time.Sleep(5 * time.Second)

		// The same as the last one made, a few seconds later.
		rec = postAircraft(t, s, http.MethodPost, coui, other, file())
		if rec.Code != http.StatusOK || fake.count() != 3 {
			t.Errorf("later: %d, made %d", rec.Code, fake.count())
		}

		// While one is made, another waits for nothing.
		fake.mu.Lock()
		fake.block = make(chan struct{})
		fake.mu.Unlock()

		done := make(chan int)

		third := strings.Replace(simJSON, `"lbs":170`, `"lbs":190`, 1)

		time.Sleep(2 * time.Second)

		go func() {
			done <- postAircraft(t, s, http.MethodPost, coui, third, file()).Code
		}()

		synctest.Wait()

		rec = postAircraft(t, s, http.MethodPost, coui, other, file())
		if rec.Code != http.StatusTooManyRequests || strings.TrimSpace(rec.Body.String()) !=
			routeserver.ErrBeingCreated.Error() {
			t.Errorf("meanwhile: %d %s", rec.Code, rec.Body)
		}

		close(fake.block)

		if code := <-done; code != http.StatusOK {
			t.Errorf("blocked: %d", code)
		}
	})
}

var errTestDenied = errors.New("couldn't save the aircraft: denied")

// The maker's error is the answer, and a failed one may be tried again
// after a moment; one that takes too long ends after AircraftWait.
func TestAircraftFails(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &maker{err: errTestDenied}
		s, _ := aircraftServer(t, fake)

		for range 2 {
			time.Sleep(2 * time.Second)

			rec := postAircraft(t, s, http.MethodPost, coui, simJSON, file())
			if rec.Code != http.StatusInternalServerError ||
				!strings.Contains(rec.Body.String(), "couldn't save the aircraft: denied") {
				t.Errorf("%d %s", rec.Code, rec.Body)
			}
		}

		fake.mu.Lock()
		fake.err, fake.block = nil, make(chan struct{})
		fake.mu.Unlock()

		time.Sleep(2 * time.Second)

		start := time.Now()

		rec := postAircraft(t, s, http.MethodPost, coui, simJSON, file())
		if rec.Code != http.StatusInternalServerError ||
			time.Since(start) != routeserver.AircraftWait {
			t.Errorf("slow: %d after %v", rec.Code, time.Since(start))
		}

		// Stopping, none is made.
		s.Stop()

		rec = postAircraft(t, s, http.MethodPost, coui, simJSON, file())
		if rec.Code != http.StatusServiceUnavailable || fake.count() != 3 {
			t.Errorf("stopping: %d, made %d", rec.Code, fake.count())
		}
	})
}

// A maker that panics, which net/http recovers from, doesn't keep the
// next one from being made.
func TestAircraftMakerPanics(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		panicked := false

		s, _ := aircraftServerOf(t, &routeserver.Config{
			Aircraft: func(context.Context, *aircraft.Sim) (*aircraft.Result, error) {
				if !panicked {
					panicked = true

					panic("maker")
				}

				return &aircraft.Result{File: "made.aircraft"}, nil
			},
		})

		func() {
			defer func() { _ = recover() }()

			postAircraft(t, s, http.MethodPost, coui, simJSON, file())
		}()

		time.Sleep(2 * time.Second)

		rec := postAircraft(t, s, http.MethodPost, coui, simJSON, file())
		if !panicked || rec.Code != http.StatusOK {
			t.Errorf("after a panic: %d %s", rec.Code, rec.Body)
		}
	})
}

// Its answer is proven, as the forms', and the server's own on the loopback
// takes the body, unlike any other request's.
func TestAircraftProvenAndServed(t *testing.T) {
	t.Parallel()

	s, _ := aircraftServerOf(t, &routeserver.Config{Aircraft: (&maker{}).make, Token: token})

	target := routeserver.AircraftPath + "?nonce=" + nonce
	req := httptest.NewRequestWithContext(t.Context(), http.MethodPost,
		"http://"+routeserver.Addr+target, strings.NewReader(simJSON))
	req.Host = routeserver.Addr
	req.Header.Set("Origin", coui)
	req.Header.Set(routeserver.FileHeader, "1")

	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK || rec.Header().Get(routeserver.ProofHeader) !=
		proofOf(rec, http.MethodPost, target) {
		t.Errorf("%d %v", rec.Code, rec.Header())
	}

	// Another server: one aircraft is asked for per few seconds.
	s, _ = aircraftServer(t, &maker{})
	addr, _, _ := serve(t, s)

	req, _ = http.NewRequestWithContext(t.Context(), http.MethodPost,
		"http://"+addr+routeserver.AircraftPath, bytes.NewReader([]byte(simJSON)))
	req.Header.Set(routeserver.FileHeader, "1")
	req.Header.Set("Origin", coui)

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}

	defer drain(resp)

	if resp.StatusCode != http.StatusOK {
		t.Errorf("served: %d", resp.StatusCode)
	}
}

// However many requests come, e.g. of another MSFS package, one aircraft
// is asked for per few seconds, and 30 in an hour; requests refused as
// invalid are logged once a minute.
func TestAircraftLimits(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		fake := &maker{}
		s, out := aircraftServer(t, fake)

		body := func(i int) string {
			return strings.Replace(simJSON, "Test Trainer", "Test Trainer "+strconv.Itoa(i), 1)
		}

		made := 0

		for i := range 100 {
			if postAircraft(t, s, http.MethodPost, coui, body(i), file()).Code == http.StatusOK {
				made++
			}
		}

		if made != 1 {
			t.Errorf("at once: %d made", made)
		}

		for i := range 40 {
			time.Sleep(2 * time.Second)

			rec := postAircraft(t, s, http.MethodPost, coui, body(100+i), file())
			if rec.Code == http.StatusOK {
				made++
			} else if strings.TrimSpace(rec.Body.String()) != routeserver.ErrTooMany.Error() {
				t.Errorf("%d: %d %s", i, rec.Code, rec.Body)
			}
		}

		if made != 30 || fake.count() != 30 {
			t.Errorf("in an hour: %d made", made)
		}

		// An hour after the first, the next.
		time.Sleep(time.Hour - 80*time.Second)

		if rec := postAircraft(
			t,
			s,
			http.MethodPost,
			coui,
			body(200),
			file(),
		); rec.Code != http.StatusOK {
			t.Errorf("an hour later: %d %s", rec.Code, rec.Body)
		}

		invalid := strings.Replace(simJSON, "D-EXXX", "", 1)

		for range 10 {
			postAircraft(t, s, http.MethodPost, coui, invalid, file())
		}

		time.Sleep(time.Minute)
		postAircraft(t, s, http.MethodPost, coui, invalid, file())

		if n := strings.Count(
			out.String(),
			"route: aircraft: the sim gives no registration",
		); n != 2 {
			t.Errorf("logged %d times:\n%s", n, out.String())
		}
	})
}

// A body declared but never sent holds the connection no longer than the
// body may take: the answer is a 400, and nothing is made.
func TestAircraftBodyNeverSent(t *testing.T) {
	t.Parallel()

	fake := &maker{}
	s, _ := aircraftServer(t, fake)
	routeserver.SetReadBody(s, 100*time.Millisecond)

	addr, _, _ := serve(t, s)

	d := net.Dialer{}

	conn, err := d.DialContext(t.Context(), "tcp", addr)
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = conn.Close() }()

	_, err = io.WriteString(conn, "POST "+routeserver.AircraftPath+" HTTP/1.1\r\nHost: "+addr+
		"\r\nOrigin: "+coui+"\r\n"+routeserver.FileHeader+": 1\r\nContent-Length: 1000\r\n\r\n{")
	if err != nil {
		t.Fatal(err)
	}

	// Far longer than the body may take: a server that waits for it
	// gives no answer in time.
	err = conn.SetReadDeadline(time.Now().Add(10 * time.Second))
	if err != nil {
		t.Fatal(err)
	}

	resp, err := http.ReadResponse(bufio.NewReader(conn), nil)
	if err != nil {
		t.Fatalf("no answer: %v", err)
	}

	drain(resp)

	if resp.StatusCode != http.StatusBadRequest || fake.count() != 0 {
		t.Errorf("%d, made %d", resp.StatusCode, fake.count())
	}
}

// The answer comes also when making the aircraft, e.g. asking SimBrief,
// takes longer than an answer to /route may, also when proven, as the
// answer is held back for its proof.
func TestAircraftSlowMaker(t *testing.T) {
	t.Parallel()

	for _, proven := range []bool{false, true} {
		cfg := routeserver.Config{
			Aircraft: func(context.Context, *aircraft.Sim) (*aircraft.Result, error) {
				time.Sleep(300 * time.Millisecond)

				return &aircraft.Result{File: "slow.aircraft"}, nil
			},
		}

		path := routeserver.AircraftPath

		if proven {
			cfg.Token = token

			path += "?nonce=" + nonce
		}

		s, _ := aircraftServerOf(t, &cfg)
		routeserver.SetWriteTimeout(s, 50*time.Millisecond)

		addr, _, _ := serve(t, s)

		req, _ := http.NewRequestWithContext(t.Context(), http.MethodPost, "http://"+addr+path,
			strings.NewReader(simJSON))
		req.Header.Set(routeserver.FileHeader, "1")
		req.Header.Set("Origin", coui)

		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("proven %v: %v", proven, err)
		}

		body, err := io.ReadAll(resp.Body)
		_ = resp.Body.Close()

		if err != nil || resp.StatusCode != http.StatusOK ||
			!strings.Contains(string(body), "slow.aircraft") {
			t.Errorf("proven %v: %d %s, %v", proven, resp.StatusCode, body, err)
		}
	}
}
