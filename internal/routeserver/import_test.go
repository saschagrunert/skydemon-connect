package routeserver_test

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
)

// testSavedText is what an import that saved a plan says, made up.
const testSavedText = "Saved SimBrief.flightplan to SkyDemon's Routes folder."

// importer is an Importer that counts its imports, answering err, or else
// testSavedText; block holds it until closed or its context is done, if
// not nil.
type importer struct {
	mu       sync.Mutex
	n        int
	err      error
	block    chan struct{}
	deadline time.Duration
}

func (imp *importer) run(ctx context.Context) (string, error) {
	imp.mu.Lock()
	imp.n++
	block := imp.block

	if d, ok := ctx.Deadline(); ok {
		imp.deadline = time.Until(d)
	}
	imp.mu.Unlock()

	if block != nil {
		select {
		case <-block:
		case <-ctx.Done():
			return "", fmt.Errorf("import: %w", ctx.Err())
		}
	}

	if imp.err != nil {
		return "", imp.err
	}

	return testSavedText, nil
}

func (imp *importer) count() int {
	imp.mu.Lock()
	defer imp.mu.Unlock()

	return imp.n
}

// importServer serves no route, with imp importing, unless nil.
func importServer(t *testing.T, imp *importer) *routeserver.Server {
	t.Helper()

	cfg := routeserver.Config{}
	if imp != nil {
		cfg.Importer = imp.run
	}

	s, _ := aircraftServerOf(t, &cfg)

	return s
}

// postImport is a request of method to ImportPath, from the sim, with
// header.
func postImport(
	t *testing.T,
	s http.Handler,
	method string,
	header map[string]string,
) *httptest.ResponseRecorder {
	t.Helper()

	return requestTo(t, s, routeserver.ImportPath, method, coui, header)
}

// The EFB app's POST imports, and gets what the import said as JSON, which
// the app may read.
func TestImportDone(t *testing.T) {
	t.Parallel()

	imp := &importer{}
	s := importServer(t, imp)

	rec := postImport(t, s, http.MethodPost, file())

	var got routeserver.Imported

	err := json.Unmarshal(rec.Body.Bytes(), &got)
	if rec.Code != http.StatusOK || err != nil || got.Text != testSavedText ||
		rec.Header().Get("Content-Type") != "application/json" ||
		rec.Header().Get("Access-Control-Allow-Origin") != coui || imp.count() != 1 {
		t.Fatalf("%d %v %s, %v", rec.Code, rec.Header(), rec.Body, err)
	}

	// Within ImportWait.
	if imp.deadline <= 0 || imp.deadline > routeserver.ImportWait {
		t.Errorf("deadline in %v", imp.deadline)
	}
}

// Only the sim's pages, with the header and without a body, may import: a
// web page's preflight and POST are refused, as are a POST without the
// header, one with a body, one to another host and another method;
// without an importer, there is nothing to import.
func TestImportRefused(t *testing.T) {
	t.Parallel()

	imp := &importer{}
	s := importServer(t, imp)

	preflight := map[string]string{
		"Access-Control-Request-Method":  http.MethodPost,
		"Access-Control-Request-Headers": routeserver.FileHeader,
	}

	rec := postImport(t, s, http.MethodOptions, preflight)
	if rec.Code != http.StatusNoContent ||
		rec.Header().Get("Access-Control-Allow-Origin") != coui ||
		rec.Header().Get("Access-Control-Allow-Headers") != routeserver.FileHeader ||
		rec.Header().Get("Access-Control-Allow-Methods") != http.MethodPost {
		t.Errorf("sim's preflight: %d %v", rec.Code, rec.Header())
	}

	web, sim := "https://example.com", coui
	notOne := map[string]string{routeserver.FileHeader: "0"}

	// Each to ImportPath, refused with code; a request of the sim's but
	// for what is named.
	for _, tc := range []struct {
		name, method, origin, host, body string
		header                           map[string]string
		code                             int
	}{
		{"web page's preflight", http.MethodOptions, web, "", "", preflight, http.StatusForbidden},
		{"web page's POST", http.MethodPost, web, "", "", file(), http.StatusForbidden},
		{"null origin", http.MethodPost, "null", "", "", file(), http.StatusForbidden},
		{"without the header", http.MethodPost, sim, "", "", nil, http.StatusForbidden},
		{"header not 1", http.MethodPost, sim, "", "", notOne, http.StatusForbidden},
		{"GET", http.MethodGet, sim, "", "", file(), http.StatusMethodNotAllowed},
		{"with a body", http.MethodPost, sim, "", "{}", file(), http.StatusBadRequest},
		{"another host", http.MethodPost, sim, "evil.example", "", file(), http.StatusForbidden},
	} {
		host := cmp.Or(tc.host, routeserver.Addr)
		req := httptest.NewRequestWithContext(t.Context(), tc.method,
			"http://"+host+routeserver.ImportPath, strings.NewReader(tc.body))
		req.Host = host
		req.Header.Set("Origin", tc.origin)

		for k, v := range tc.header {
			req.Header.Set(k, v)
		}

		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, req)

		if rec.Code != tc.code {
			t.Errorf("%s: %d %s", tc.name, rec.Code, rec.Body)
		}
	}

	if imp.count() != 0 {
		t.Errorf("imported %d", imp.count())
	}

	if rec := postImport(
		t,
		importServer(t, nil),
		http.MethodPost,
		file(),
	); rec.Code != http.StatusNotFound {
		t.Errorf("without an importer: %d", rec.Code)
	}
}

// textError is an error of the text, a sentence, as the tray says it.
type textError string

func (e textError) Error() string { return string(e) }

const errTestNoUser = textError(
	"No SimBrief user set up: type it in Settings… in the tray menu.")

// The importer's error is the answer, as the tray says it: one running
// already is 429, the app stopping 503, any other 500. A slow import ends
// after ImportWait, and none runs while the server stops.
func TestImportFails(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		imp := &importer{}
		s := importServer(t, imp)

		for _, tc := range []struct {
			err  error
			code int
			want string
		}{
			{errTestNoUser, http.StatusInternalServerError, errTestNoUser.Error()},
			{
				fmt.Errorf("tray: %w", routeserver.ErrImporting), http.StatusTooManyRequests,
				routeserver.ErrImporting.Error(),
			},
			{routeserver.ErrStopping, http.StatusServiceUnavailable, routeserver.ErrStopping.Error()},
		} {
			time.Sleep(5 * time.Second)

			imp.mu.Lock()
			imp.err = tc.err
			imp.mu.Unlock()

			rec := postImport(t, s, http.MethodPost, file())
			if rec.Code != tc.code || strings.TrimSpace(rec.Body.String()) != tc.want {
				t.Errorf("%v: %d %q", tc.err, rec.Code, rec.Body)
			}
		}

		imp.mu.Lock()
		imp.err, imp.block = nil, make(chan struct{})
		imp.mu.Unlock()

		time.Sleep(5 * time.Second)

		start := time.Now()

		rec := postImport(t, s, http.MethodPost, file())
		if rec.Code != http.StatusInternalServerError ||
			time.Since(start) != routeserver.ImportWait ||
			!strings.Contains(rec.Body.String(), "deadline exceeded") {
			t.Errorf("slow: %d %s after %v", rec.Code, rec.Body, time.Since(start))
		}

		s.Stop()
		time.Sleep(5 * time.Second)

		rec = postImport(t, s, http.MethodPost, file())
		if rec.Code != http.StatusServiceUnavailable || imp.count() != 4 {
			t.Errorf("stopping: %d, imported %d", rec.Code, imp.count())
		}
	})
}

// However many requests come, e.g. of another MSFS package, one import is
// asked for per 5 seconds, and 20 in an hour.
func TestImportLimits(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		imp := &importer{}
		s := importServer(t, imp)

		done := 0

		for range 50 {
			rec := postImport(t, s, http.MethodPost, file())
			if rec.Code == http.StatusOK {
				done++
			} else if rec.Code != http.StatusTooManyRequests ||
				strings.TrimSpace(rec.Body.String()) != routeserver.ErrTooSoon.Error() {
				t.Errorf("at once: %d %s", rec.Code, rec.Body)
			}
		}

		if done != 1 {
			t.Errorf("at once: %d imported", done)
		}

		time.Sleep(4 * time.Second)

		if rec := postImport(t, s, http.MethodPost, file()); rec.Code !=
			http.StatusTooManyRequests {
			t.Errorf("4 s later: %d", rec.Code)
		}

		for i := range 30 {
			time.Sleep(5 * time.Second)

			rec := postImport(t, s, http.MethodPost, file())
			if rec.Code == http.StatusOK {
				done++
			} else if strings.TrimSpace(rec.Body.String()) !=
				routeserver.ErrTooManyImports.Error() {
				t.Errorf("%d: %d %s", i, rec.Code, rec.Body)
			}
		}

		if done != 20 || imp.count() != 20 {
			t.Errorf("in an hour: %d imported, %d run", done, imp.count())
		}

		// An hour after the first, the next.
		time.Sleep(time.Hour - 154*time.Second)

		if rec := postImport(
			t,
			s,
			http.MethodPost,
			file(),
		); rec.Code != http.StatusOK {
			t.Errorf("an hour later: %d %s", rec.Code, rec.Body)
		}
	})
}

// An import the importer refused, as another runs or the app stops,
// counts for neither the 5 seconds nor the hour, as an aircraft asked for
// while another is made doesn't: the next is imported at once.
func TestImportRefusedNotCounted(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		imp := &importer{}
		s := importServer(t, imp)

		refusals := []struct {
			err  error
			want error
		}{
			{fmt.Errorf("tray: %w", routeserver.ErrImporting), routeserver.ErrImporting},
			{routeserver.ErrStopping, routeserver.ErrStopping},
		}

		for i := range 30 {
			refused := refusals[i%len(refusals)]

			imp.mu.Lock()
			imp.err = refused.err
			imp.mu.Unlock()

			rec := postImport(t, s, http.MethodPost, file())
			if strings.TrimSpace(rec.Body.String()) != refused.want.Error() {
				t.Fatalf("%d: %d %s", i, rec.Code, rec.Body)
			}
		}

		imp.mu.Lock()
		imp.err = nil
		imp.mu.Unlock()

		if rec := postImport(t, s, http.MethodPost, file()); rec.Code != http.StatusOK ||
			imp.count() != 31 {
			t.Errorf("then: %d %s, run %d", rec.Code, rec.Body, imp.count())
		}

		// One imported counts.
		if rec := postImport(t, s, http.MethodPost, file()); rec.Code !=
			http.StatusTooManyRequests || imp.count() != 31 {
			t.Errorf("again: %d %s", rec.Code, rec.Body)
		}
	})
}

// Its answer is proven, as the forms', and comes also when the import
// takes longer than an answer to /route may, as the answer is held back
// for its proof.
func TestImportProvenAndSlow(t *testing.T) {
	t.Parallel()

	imp := &importer{}
	s, _ := aircraftServerOf(t, &routeserver.Config{Importer: imp.run, Token: token})

	target := routeserver.ImportPath + "?nonce=" + nonce

	rec := requestTo(t, s, target, http.MethodPost, coui, file())
	if rec.Code != http.StatusOK || rec.Header().Get(routeserver.ProofHeader) !=
		proofOf(rec, http.MethodPost, target) {
		t.Errorf("%d %v", rec.Code, rec.Header())
	}

	s, _ = aircraftServerOf(t, &routeserver.Config{
		Importer: func(context.Context) (string, error) {
			time.Sleep(300 * time.Millisecond)

			return testSavedText, nil
		},
		Token: token,
	})
	routeserver.SetWriteTimeout(s, 50*time.Millisecond)

	addr, _, _ := serve(t, s)

	req, _ := http.NewRequestWithContext(t.Context(), http.MethodPost, "http://"+addr+target,
		http.NoBody)
	req.Header.Set(routeserver.FileHeader, "1")
	req.Header.Set("Origin", coui)

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}

	body, err := io.ReadAll(resp.Body)
	_ = resp.Body.Close()

	if err != nil || resp.StatusCode != http.StatusOK ||
		!strings.Contains(string(body), "SimBrief.flightplan") ||
		resp.Header.Get(routeserver.ProofHeader) == "" {
		t.Errorf("slow: %d %s, %v", resp.StatusCode, body, err)
	}
}
