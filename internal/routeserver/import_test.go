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
	"github.com/saschagrunert/skydemon-connect/internal/routeserver/pace"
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

func (imp *importer) run(ctx context.Context) (routeserver.Imported, error) {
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
			return routeserver.Imported{}, fmt.Errorf("import: %w", ctx.Err())
		}
	}

	if imp.err != nil {
		return routeserver.Imported{}, imp.err
	}

	return routeserver.Imported{Text: testSavedText}, nil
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

// tooManyImports is what a pilot is told who asks for a seventh import in
// an hour, the first at 00:00:30Z: the minute is rounded up.
const tooManyImports = "no more than 6 imports an hour from the EFB app: tap again after " +
	"01:01Z, or click Import latest SimBrief plan in the tray menu on the PC now"

// However many requests come, e.g. of another MSFS package, one import is
// asked for per 5 seconds, and 6 in an hour; the others are told when the
// next is imported, and of the tray's import.
func TestImportLimits(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		imp := &importer{}
		s := importServer(t, imp)

		done := 0

		time.Sleep(30 * time.Second)

		for range 50 {
			rec := postImport(t, s, http.MethodPost, file())
			if rec.Code == http.StatusOK {
				done++
			} else if rec.Code != http.StatusTooManyRequests ||
				strings.TrimSpace(rec.Body.String()) != pace.ErrTooSoon.Error() {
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
			} else if rec.Code != http.StatusTooManyRequests ||
				strings.TrimSpace(rec.Body.String()) != tooManyImports {
				t.Errorf("%d: %d %s", i, rec.Code, rec.Body)
			}
		}

		if done != 6 || imp.count() != 6 {
			t.Errorf("in an hour: %d imported, %d run", done, imp.count())
		}

		// The first was 154 s ago. The time told stays the same.
		time.Sleep(time.Hour - 155*time.Second)

		if rec := postImport(t, s, http.MethodPost, file()); rec.Code !=
			http.StatusTooManyRequests ||
			strings.TrimSpace(rec.Body.String()) != tooManyImports {
			t.Errorf("1 s before the hour is over: %d %s", rec.Code, rec.Body)
		}

		// An hour after the first, the next.
		time.Sleep(time.Second)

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

// The EFB app's POST opens the plan imported last in SkyDemon, as an
// import does it, however many requests come once per 5 seconds, and 20
// times in an hour, whatever file it names; without one to open it, there
// is nothing to open.
func TestOpenPlan(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		imp := &importer{}
		s, _ := aircraftServerOf(t, &routeserver.Config{OpenPlan: imp.run})

		var last *httptest.ResponseRecorder

		for i := range 25 {
			for _, wait := range []time.Duration{4 * time.Second, time.Second} {
				last = requestTo(t, s, routeserver.OpenPath+`?path=C:\x.exe`, http.MethodPost, coui,
					file())

				time.Sleep(wait)
			}

			if want := min(i+1, 20); imp.count() != want ||
				last.Code != http.StatusTooManyRequests {
				t.Errorf("%d: %d opened, %d", i, imp.count(), last.Code)
			}
		}

		if got := strings.TrimSpace(last.Body.String()); got !=
			routeserver.ErrTooManyOpens.Error() {
			t.Errorf("told %q", got)
		}

		time.Sleep(time.Hour)

		last = requestTo(t, s, routeserver.OpenPath, http.MethodPost, coui, file())
		if last.Code != http.StatusOK || !strings.Contains(last.Body.String(), testSavedText) {
			t.Errorf("later: %d %s", last.Code, last.Body)
		}
	})

	rec := requestTo(t, importServer(t, &importer{}), routeserver.OpenPath, http.MethodPost, coui,
		file())
	if rec.Code != http.StatusNotFound {
		t.Errorf("without one: %d", rec.Code)
	}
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
		Importer: func(context.Context) (routeserver.Imported, error) {
			time.Sleep(300 * time.Millisecond)

			return routeserver.Imported{Text: testSavedText}, nil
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

// answerer is an Answerer that notes its answers, answering err, or else
// what it did.
type answerer struct {
	mu      sync.Mutex
	answers []string
	err     error
}

func (a *answerer) answer(
	_ context.Context,
	ask string,
	replace bool,
) (routeserver.Imported, error) {
	a.mu.Lock()
	defer a.mu.Unlock()

	a.answers = append(a.answers, fmt.Sprint(ask, " ", replace))
	if a.err != nil {
		return routeserver.Imported{}, a.err
	}

	if replace {
		return routeserver.Imported{Text: "Replaced", Warns: true}, nil
	}

	return routeserver.Imported{Text: "Kept"}, nil
}

// postAnswer is the EFB app's POST of query to AnswerPath, from the sim.
func postAnswer(t *testing.T, s http.Handler, query string) *httptest.ResponseRecorder {
	t.Helper()

	return requestTo(t, s, routeserver.AnswerPath+"?"+query, http.MethodPost, coui, file())
}

// An import's question is asked as Imported's Ask, and the EFB app's POST
// to AnswerPath answers it, by its ID: replace or keep, answered as JSON,
// as an import is; a question no longer open is 409. Only the sim's
// pages, with the header, may answer, an ID and 1 or 0 for replace, each
// a second apart at most; without an Answerer, there is nothing to
// answer.
func TestImportAnswer(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		s, _ := aircraftServerOf(t, &routeserver.Config{
			Importer: func(context.Context) (routeserver.Imported, error) {
				return routeserver.Imported{Text: "Replace it?", Ask: "Q1"}, nil
			},
		})

		rec := postImport(t, s, http.MethodPost, file())

		var asked routeserver.Imported

		err := json.Unmarshal(rec.Body.Bytes(), &asked)
		if rec.Code != http.StatusOK || err != nil || asked.Text != "Replace it?" ||
			asked.Ask != "Q1" || !strings.Contains(rec.Body.String(), `"ask":"Q1"`) {
			t.Fatalf("asked: %d %s, %v", rec.Code, rec.Body, err)
		}

		ans := &answerer{}
		s, _ = aircraftServerOf(t, &routeserver.Config{Answer: ans.answer})

		for _, tc := range []struct {
			query, want string
			code        int
		}{
			{"ask=Q1&replace=1", "Replaced", http.StatusOK},
			{"ask=Q1&replace=0", "Kept", http.StatusOK},
			{"ask=Q1", routeserver.ReplaceParam + " must be 1 or 0", http.StatusBadRequest},
			{
				"ask=Q1&replace=yes", routeserver.ReplaceParam + " must be 1 or 0",
				http.StatusBadRequest,
			},
			{"replace=1", routeserver.AskParam + " must be a question's ID", http.StatusBadRequest},
			{
				"ask=" + strings.Repeat("Q", 65) + "&replace=1",
				routeserver.AskParam + " must be a question's ID", http.StatusBadRequest,
			},
		} {
			time.Sleep(time.Second)

			rec := postAnswer(t, s, tc.query)
			if rec.Code != tc.code || strings.TrimSpace(rec.Body.String()) != tc.want &&
				!strings.Contains(rec.Body.String(), `"text":"`+tc.want+`"`) ||
				strings.Contains(rec.Body.String(), `"ask"`) ||
				strings.Contains(rec.Body.String(), `"warns":true`) != (tc.want == "Replaced") {
				t.Errorf("%s: %d %s", tc.query, rec.Code, rec.Body)
			}
		}

		if strings.Join(ans.answers, ",") != "Q1 true,Q1 false" {
			t.Errorf("answers %q", ans.answers)
		}

		// Too soon after the last.
		time.Sleep(time.Second)
		postAnswer(t, s, "ask=Q1&replace=1")

		if rec := postAnswer(t, s, "ask=Q1&replace=1"); rec.Code != http.StatusTooManyRequests {
			t.Errorf("too soon: %d %s", rec.Code, rec.Body)
		}

		for _, tc := range []struct {
			err  error
			code int
		}{
			{routeserver.ErrNoQuestion, http.StatusConflict},
			{routeserver.ErrImporting, http.StatusTooManyRequests},
			{routeserver.ErrStopping, http.StatusServiceUnavailable},
			{errTestNoUser, http.StatusInternalServerError},
		} {
			time.Sleep(time.Second)

			ans.mu.Lock()
			ans.err = tc.err
			ans.mu.Unlock()

			rec := postAnswer(t, s, "ask=Q1&replace=1")
			if rec.Code != tc.code || strings.TrimSpace(rec.Body.String()) != tc.err.Error() {
				t.Errorf("%v: %d %s", tc.err, rec.Code, rec.Body)
			}
		}

		// A web page's, or one without the header, is refused.
		n := len(ans.answers)

		time.Sleep(time.Second)

		if rec := requestTo(t, s, routeserver.AnswerPath+"?ask=Q1&replace=1", http.MethodPost,
			"https://example.com", file()); rec.Code != http.StatusForbidden {
			t.Errorf("web page: %d", rec.Code)
		}

		if rec := requestTo(t, s, routeserver.AnswerPath+"?ask=Q1&replace=1", http.MethodPost,
			coui, nil); rec.Code != http.StatusForbidden {
			t.Errorf("without the header: %d", rec.Code)
		}

		if len(ans.answers) != n {
			t.Errorf("answered %q", ans.answers)
		}

		if rec := postAnswer(t, importServer(t, nil), "ask=Q1&replace=1"); rec.Code !=
			http.StatusNotFound {
			t.Errorf("without an answerer: %d", rec.Code)
		}
	})
}

// Answers are taken one a second at most, and 40 an hour: any MSFS
// package can send them, each asked for by an import first. An hour on,
// they are taken again.
func TestImportAnswersPerHour(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		ans := &answerer{}
		s, _ := aircraftServerOf(t, &routeserver.Config{Answer: ans.answer})

		for i := range 40 {
			if rec := postAnswer(t, s, "ask=Q1&replace=0"); rec.Code != http.StatusOK {
				t.Fatalf("answer %d: %d %s", i+1, rec.Code, rec.Body)
			}

			time.Sleep(time.Second)
		}

		rec := postAnswer(t, s, "ask=Q1&replace=0")
		if rec.Code != http.StatusTooManyRequests ||
			strings.TrimSpace(rec.Body.String()) != routeserver.ErrTooManyAnswers.Error() ||
			len(ans.answers) != 40 {
			t.Errorf("41st: %d %s, %d answered", rec.Code, rec.Body, len(ans.answers))
		}

		time.Sleep(time.Hour)

		if rec := postAnswer(t, s, "ask=Q1&replace=0"); rec.Code != http.StatusOK {
			t.Errorf("an hour on: %d %s", rec.Code, rec.Body)
		}
	})
}

// Answers refused as another import runs, or the app stops, aren't
// counted: the next is taken a second on, also after 40 of them.
func TestImportAnswersRefusedUncounted(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		ans := &answerer{err: routeserver.ErrImporting}
		s, _ := aircraftServerOf(t, &routeserver.Config{Answer: ans.answer})

		for i := range 45 {
			time.Sleep(time.Second)

			if rec := postAnswer(
				t,
				s,
				"ask=Q1&replace=1",
			); rec.Code != http.StatusTooManyRequests ||
				strings.TrimSpace(rec.Body.String()) != routeserver.ErrImporting.Error() {
				t.Fatalf("answer %d: %d %s", i+1, rec.Code, rec.Body)
			}
		}

		ans.mu.Lock()
		ans.err = nil
		ans.mu.Unlock()

		// A refused one counts for answerEvery neither.
		if rec := postAnswer(t, s, "ask=Q1&replace=1"); rec.Code != http.StatusOK {
			t.Errorf("then: %d %s", rec.Code, rec.Body)
		}
	})
}
