package geonames

import (
	"archive/zip"
	"bufio"
	"bytes"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/iotest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fetch"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

// server serves GeoNames' dumps with answer, counting the requests and
// keeping their paths and User-Agents.
type server struct {
	*httptest.Server

	mu       sync.Mutex
	requests []string
	agents   []string
}

// serve starts a server that answers with answer until the test ends.
func serve(t *testing.T, answer http.HandlerFunc) *server {
	t.Helper()

	s := &server{Server: nil, mu: sync.Mutex{}, requests: nil, agents: nil}
	s.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		s.requests = append(s.requests, r.URL.Path)
		s.agents = append(s.agents, r.Header.Get("User-Agent"))
		s.mu.Unlock()

		answer(w, r)
	}))
	t.Cleanup(s.Close)

	return s
}

// count is how many requests came.
func (s *server) count() int {
	s.mu.Lock()
	defer s.mu.Unlock()

	return len(s.requests)
}

// testClient is a client of s, on a clock of its own.
func testClient(s *server) (*Client, *testutil.Clock) {
	c := New(s.URL+"/", "SkyDemonConnect/test")
	clk := testutil.NewClock(time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC))
	c.now, c.gate = clk.Now, throttle.NewGate(requestGap, clk.Now, clk.Sleep)

	return c, clk
}

// empty reports whether dir has no files, e.g. no download left over.
func empty(t *testing.T, dir string) bool {
	t.Helper()

	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}

	return len(entries) == 0
}

// A country's places come from its zip, asked for by its code only, with
// the User-Agent, at most one request a second; the download goes once
// read.
func TestCountry(t *testing.T) {
	t.Parallel()

	zipped := zipOf(t, "AT.txt", village("Moosbichl", 47.23456, 13.34567)+"\n"+
		line("Hoher Testkogel", "Hoher Testkogel", "T", "PK", "AT", 47.01234, 13.23456))
	s := serve(t, func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write(zipped) })
	c, clk := testClient(s)
	dir := t.TempDir()

	dump, err := c.Country(t.Context(), "AT", dir)
	if err != nil || len(dump.Places) != 1 || dump.Places[0].Name != "Moosbichl" ||
		dump.Source != "GeoNames AT" || dump.Skipped != 1 || len(dump.SHA256) != 64 {
		t.Fatalf("%+v: %v", dump, err)
	}

	clk.Add(300 * time.Millisecond)

	_, err = c.Country(t.Context(), "AT", dir)
	if err != nil {
		t.Fatal(err)
	}

	if s.requests[0] != "/AT.zip" || s.agents[0] != "SkyDemonConnect/test" || s.count() != 2 ||
		len(clk.Slept()) != 1 || clk.Slept()[0] != 700*time.Millisecond {
		t.Errorf("requests %v, agents %v, slept %v", s.requests, s.agents, clk.Slept())
	}

	if !empty(t, dir) {
		t.Error("the download was left over")
	}

	// Not a country's code: nothing is asked.
	_, err = c.Country(t.Context(), "a/", dir)
	if !errors.Is(err, ErrNoCountry) || s.count() != 2 {
		t.Errorf("%v, %d requests", err, s.count())
	}
}

// A zip too large, by its length or its bytes, one without the text of
// the places, and a redirect to plain HTTP are errors, and leave no
// download.
func TestCountryRefuses(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name   string
		answer http.HandlerFunc
		is     error
	}{
		{"too long", func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Length", "1000000")
			w.WriteHeader(http.StatusOK)
		}, fileio.ErrTooBig},
		{"too many bytes", func(w http.ResponseWriter, _ *http.Request) {
			if f, ok := w.(http.Flusher); ok {
				f.Flush()
			}

			_, _ = w.Write(make([]byte, 2000))
		}, fileio.ErrTooBig},
		{"no text", func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write(zipOf(t, "readme.txt", "none"))
		}, ErrNoText},
		{"unknown compression", func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write(rawZipOf(t, "AT.txt", 99))
		}, zip.ErrAlgorithm},
		{"redirect", func(w http.ResponseWriter, r *http.Request) {
			http.Redirect(w, r, "http://example.invalid/AT.zip", http.StatusFound)
		}, fetch.ErrOffSite},
		{"redirect elsewhere", func(w http.ResponseWriter, r *http.Request) {
			http.Redirect(w, r, "https://geonames.org.example.invalid/AT.zip", http.StatusFound)
		}, fetch.ErrOffSite},
		{"server down", func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusBadGateway)
		}, errStatus},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			c, _ := testClient(serve(t, tc.answer))
			c.maxZip = 1000
			dir := t.TempDir()

			_, err := c.Country(t.Context(), "AT", dir)
			if !errors.Is(err, tc.is) {
				t.Errorf("%v", err)
			}

			// What came, but can't be used, isn't fetched again soon.
			unusable := errors.Is(tc.is, fileio.ErrTooBig) || errors.Is(tc.is, ErrNoText) ||
				errors.Is(tc.is, zip.ErrAlgorithm)
			if errors.Is(err, ErrUnusable) != unusable {
				t.Errorf("unusable: %v", err)
			}

			if !empty(t, dir) {
				t.Error("the download was left over")
			}

			// None of these makes the client wait.
			if c.Backoff() != 0 {
				t.Errorf("back-off %s", c.Backoff())
			}
		})
	}
}

// rawZipOf is a zip of name, stored by method, e.g. one the reader has
// no decompressor for.
func rawZipOf(t *testing.T, name string, method uint16) []byte {
	t.Helper()

	var b bytes.Buffer

	archive := zip.NewWriter(&b)

	w, err := archive.CreateRaw(&zip.FileHeader{Name: name, Method: method})
	if err == nil {
		_, err = w.Write([]byte("places"))
	}

	if err == nil {
		err = archive.Close()
	}

	if err != nil {
		t.Fatal(err)
	}

	return b.Bytes()
}

// Only a zip that isn't whole, as of a download cut short or a web page,
// makes the client wait, as after one that broke off, twice as long as
// before; a file that couldn't be opened or read here, e.g. one a virus
// scanner held, is as it is, so that the country is asked for again soon;
// any other error of reading it makes the country's list unusable, which
// waits for that country alone. Those two end the doubling.
func TestZipErr(t *testing.T) {
	t.Parallel()

	held := &fs.PathError{Op: "open", Path: "AT-1.zip.part", Err: fs.ErrPermission}

	for _, tc := range []struct {
		err            error
		wait, unusable bool
	}{
		{zip.ErrFormat, true, false},
		{fmt.Errorf("AT.txt: read: %w", io.ErrUnexpectedEOF), true, false},
		{zip.ErrAlgorithm, false, true},
		{zip.ErrChecksum, false, true},
		{fmt.Errorf("AT.txt: %w", fileio.ErrTooBig), false, true},
		{fmt.Errorf("%w: more than 5", ErrTooMany), false, true},
		{fmt.Errorf("AT.txt: read: %w", bufio.ErrTooLong), false, true},
		{ErrNoText, false, true},
		{held, false, false},
		{fmt.Errorf("AT-1.zip.part: %w", held), false, false},
	} {
		c, _ := testClient(serve(t, http.NotFound))
		// After two downloads that broke off.
		c.slow.Next()
		c.slow.Next()

		err := c.zipErr(tc.err)
		if errors.Is(err, errBackOff) != tc.wait || errors.Is(err, ErrUnusable) != tc.unusable ||
			!strings.Contains(err.Error(), tc.err.Error()) {
			t.Errorf("%v: %v", tc.err, err)
		}

		// A download that came, but one not whole, ends the doubling.
		if next := c.slow.Next(); (next == slowBackoff) == tc.wait {
			t.Errorf("%v: next wait %s", tc.err, next)
		}
	}

	// A zip that isn't there, as one removed meanwhile, is such a file.
	c, _ := testClient(serve(t, http.NotFound))

	_, err := ReadZip(filepath.Join(t.TempDir(), "AT-1.zip.part"), "AT")

	err = c.zipErr(err)
	if errors.Is(err, ErrUnusable) || errors.Is(err, errBackOff) {
		t.Errorf("no zip: %v", err)
	}
}

// After a 429 the client asks nothing for its Retry-After, after a 403
// for an hour, returning the error meanwhile; a 404 is ErrNoCountry.
func TestCountryBacksOff(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name   string
		status int
		header string
		wait   time.Duration
	}{
		{"429", http.StatusTooManyRequests, "120", 2 * time.Minute},
		{"429 without a Retry-After", http.StatusTooManyRequests, "", throttle.RateBackoff},
		{"429 by date", http.StatusTooManyRequests, "Sun, 29 Nov 2026 12:10:00 GMT", 10 * time.Minute},
		{"429 for long", http.StatusTooManyRequests, "99999999999", throttle.MaxRetryAfter},
		{"403", http.StatusForbidden, "", blockedBackoff},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			s := serve(t, func(w http.ResponseWriter, _ *http.Request) {
				if tc.header != "" {
					w.Header().Set("Retry-After", tc.header)
				}

				w.WriteHeader(tc.status)
			})
			c, clk := testClient(s)

			_, err := c.Country(t.Context(), "AT", t.TempDir())
			if !errors.Is(err, errBackOff) || !stops(err) || c.Backoff() != tc.wait {
				t.Fatalf("%v, back-off %s", err, c.Backoff())
			}

			_, again := c.Country(t.Context(), "DE", t.TempDir())
			if again == nil || again.Error() != err.Error() || s.count() != 1 {
				t.Errorf("meanwhile %v, %d requests", again, s.count())
			}

			clk.Add(tc.wait)

			_, _ = c.Country(t.Context(), "AT", t.TempDir())
			if s.count() != 2 {
				t.Errorf("%d requests after the back-off", s.count())
			}
		})
	}

	s := serve(t, http.NotFound)
	c, _ := testClient(s)

	_, err := c.Country(t.Context(), "XX", t.TempDir())
	if !errors.Is(err, ErrNoCountry) || c.Backoff() != 0 {
		t.Errorf("404: %v, back-off %s", err, c.Backoff())
	}
}

// A download that breaks off, or takes too long, as on a slow link, or
// isn't a whole zip, e.g. a captive portal's page, makes the client ask
// nothing for an hour, twice as long each time again, up to a day; one
// that came starts that anew. One refused at once, as offline, makes it
// wait for nothing.
func TestCountrySlow(t *testing.T) {
	t.Parallel()

	// 0 breaks off, 1 comes, 2 hangs, 3 is a web page, 4 is cut short.
	var mode atomic.Int32

	zipped := zipOf(t, "AT.txt", village("Moosbichl", 47.23456, 13.34567))
	s := serve(t, func(w http.ResponseWriter, r *http.Request) {
		switch mode.Load() {
		case 0:
			w.Header().Set("Content-Length", "1000")
			_, _ = w.Write(make([]byte, 100))

			if f, ok := w.(http.Flusher); ok {
				f.Flush()
			}

			panic(http.ErrAbortHandler)
		case 1:
			_, _ = w.Write(zipped)
		case 3:
			_, _ = w.Write([]byte("<html>Sign in to the Wi-Fi</html>"))
		case 4:
			_, _ = w.Write(zipped[:len(zipped)/2])
		default:
			select {
			case <-r.Context().Done():
			case <-time.After(5 * time.Second):
			}
		}
	})
	c, clk := testClient(s)
	dir := t.TempDir()

	for i, want := range []time.Duration{time.Hour, 2 * time.Hour, 4 * time.Hour} {
		mode.Store([]int32{0, 3, 4}[i])

		_, err := c.Country(t.Context(), "AT", dir)
		if !errors.Is(err, errBackOff) || !stops(err) || c.Backoff() != want {
			t.Fatalf("%v, back-off %s, not %s", err, c.Backoff(), want)
		}

		clk.Add(want)
	}

	// 8 and 16 hours since: the next, 32, is bounded.
	c.slow.Next()
	c.slow.Next()

	_, _ = c.Country(t.Context(), "AT", dir)
	if c.Backoff() != maxSlowBackoff {
		t.Errorf("back-off %s", c.Backoff())
	}

	clk.Add(maxSlowBackoff)
	mode.Store(1)

	_, err := c.Country(t.Context(), "AT", dir)
	if err != nil || c.slow != (throttle.Backoff{Min: slowBackoff, Max: maxSlowBackoff}) {
		t.Fatalf("came: %v, slow %+v", err, c.slow)
	}

	mode.Store(2)

	c.http.Timeout = 50 * time.Millisecond

	_, err = c.Country(t.Context(), "AT", dir)
	if !errors.Is(err, errBackOff) || c.Backoff() != slowBackoff {
		t.Errorf("too long: %v, back-off %s", err, c.Backoff())
	}

	if !empty(t, dir) {
		t.Error("the download was left over")
	}

	// Refused at once, as offline: no back-off.
	off := New("https://127.0.0.1:1", "SkyDemonConnect/test")

	_, err = off.Country(t.Context(), "AT", t.TempDir())
	if err == nil || errors.Is(err, errBackOff) || off.Backoff() != 0 {
		t.Errorf("offline: %v, back-off %s", err, off.Backoff())
	}
}

// Only an answer that breaks off is errBroken, as on a slow link; a write
// that fails, e.g. on a full disk, isn't the link's.
func TestCopyBody(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name   string
		w      io.Writer
		body   io.Reader
		limit  int64
		text   string
		err    error
		broken bool
	}{
		{"whole", &bytes.Buffer{}, strings.NewReader("PK zip"), 10, "PK zip", nil, false},
		{"up to the limit", &bytes.Buffer{}, strings.NewReader("PK zip"), 3, "PK ", nil, false},
		{"broken off", &bytes.Buffer{}, iotest.ErrReader(errReset), 10, "", errReset, true},
		{"full disk", fullDisk{}, strings.NewReader("PK zip"), 10, "", errFull, false},
	} {
		n, err := copyBody(tc.w, tc.body, tc.limit)
		if n != int64(len(tc.text)) || !errors.Is(err, tc.err) ||
			(err == nil) != (tc.err == nil) || errors.Is(err, errBroken) != tc.broken ||
			slow(err) != tc.broken ||
			errors.Is(err, errUnwritten) != errors.Is(tc.err, errFull) {
			t.Errorf("%s: %d bytes, %v", tc.name, n, err)
		}

		if b, ok := tc.w.(*bytes.Buffer); ok && b.String() != tc.text {
			t.Errorf("%s: wrote %q", tc.name, b.String())
		}
	}
}

// A download that can't be written, here into a folder that isn't there,
// as to a full disk, makes the client wait an hour, each time again, not
// longer, so that a disk freed is used within the hour.
func TestCountryUnwritten(t *testing.T) {
	t.Parallel()

	s := serve(t, func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("PK"))
	})
	c, clk := testClient(s)
	dir := filepath.Join(t.TempDir(), "missing")

	for i := range 2 {
		_, err := c.Country(t.Context(), "AT", dir)
		if !errors.Is(err, errBackOff) || !strings.Contains(err.Error(), "can't be written") ||
			c.Backoff() != unwrittenBackoff {
			t.Errorf("%v, back-off %s", err, c.Backoff())
		}

		// Meanwhile nothing is asked.
		_, err = c.Country(t.Context(), "AT", dir)
		if !errors.Is(err, errBackOff) || s.count() != i+1 {
			t.Errorf("during the back-off: %v, %d requests", err, s.count())
		}

		clk.Add(unwrittenBackoff)
	}
}

var (
	errReset = errors.New("connection reset by peer")
	errFull  = errors.New("no space left on device")
)

// fullDisk is a file on a full disk.
type fullDisk struct{}

func (fullDisk) Write([]byte) (int, error) { return 0, errFull }
