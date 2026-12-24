package efbwindow_test

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/efbwindow"
)

// tapOf is the JSON of a tap of id that does do.
func tapOf(id, do string) string {
	return `{"id":"` + id + `","do":"` + do + `","of":"","seen":"route 1"}`
}

// tapID is the ID of the n-th tap of a test.
func tapID(n int) string { return "0000-000" + strconv.Itoa(n) }

// tap is the answer to the page's POST of the tap body, with change made to
// the request.
func tap(
	t *testing.T, w http.Handler, body string, change func(*http.Request),
) *httptest.ResponseRecorder {
	t.Helper()

	return post(t, w, "/tap", body, change)
}

// post is the answer to the page's POST of body to path, with change made
// to the request.
func post(
	t *testing.T, w http.Handler, path, body string, change func(*http.Request),
) *httptest.ResponseRecorder {
	t.Helper()

	req := httptest.NewRequestWithContext(t.Context(), http.MethodPost, own+path,
		strings.NewReader(body))
	req.Header.Set("Sec-Fetch-Site", "same-origin")
	req.Header.Set("Skydemonconnect-Window", "1")
	req.Header.Set("Origin", own)
	req.Header.Set("Content-Type", "application/json")

	if change != nil {
		change(req)
	}

	rec := httptest.NewRecorder()
	w.ServeHTTP(rec, req)

	return rec
}

// tapping sends the tap of id and do, whose answer's status comes once
// there is one, and lets it arrive.
func tapping(t *testing.T, w http.Handler, id, do string) <-chan int {
	t.Helper()

	status := make(chan int, 1)

	go func() { status <- tap(t, w, tapOf(id, do), nil).Code }()

	synctest.Wait()

	return status
}

// fetched are the IDs of the taps the EFB app gets as it hands h over.
func fetched(t *testing.T, w *efbwindow.Window, h *handed) []string {
	t.Helper()

	rec := answered(t, w, h)
	if rec.Code == http.StatusNoContent {
		return nil
	}

	var taps efbwindow.Taps

	err := json.Unmarshal(rec.Body.Bytes(), &taps)
	if rec.Code != http.StatusOK || err != nil || len(taps.Taps) == 0 {
		t.Fatalf("handed over: %d %s, %v", rec.Code, rec.Body, err)
	}

	ids := make([]string, 0, len(taps.Taps))
	for _, got := range taps.Taps {
		ids = append(ids, got.ID)
	}

	return ids
}

// shown is a window that shows the EFB app's page, handed over once.
func shown(t *testing.T) *efbwindow.Window {
	t.Helper()

	w := newWindow(t)
	ask(t, w)

	if code := hand(t, w, proven(w, 1, `{}`)); code != http.StatusNoContent {
		t.Fatalf("handed over: %d", code)
	}

	return w
}

// refusedPost is a POST that is refused: its body, what is changed of the
// page's own, nil for nothing, and the answer.
type refusedPost struct {
	name, body string
	change     func(*http.Request)
	want       int
}

// refusedPosts are those of good, a body that the page itself may send, by
// anything else, or otherwise.
func refusedPosts(good string) []refusedPost {
	header := func(name, value string) func(*http.Request) {
		return func(r *http.Request) { r.Header.Set(name, value) }
	}

	return []refusedPost{
		{
			"another host", good, func(r *http.Request) { r.Host = "example.com:49081" },
			http.StatusForbidden,
		},
		{
			"by the address", good, func(r *http.Request) { r.Host = "127.0.0.1:49081" },
			http.StatusForbidden,
		},
		{"a web page", good, header("Origin", "https://example.com"), http.StatusForbidden},
		{
			"another port's page",
			good,
			header("Origin", "http://localhost:8080"),
			http.StatusForbidden,
		},
		{"a page without an origin", good, header("Origin", "null"), http.StatusForbidden},
		{
			"no origin told",
			good,
			func(r *http.Request) { r.Header.Del("Origin") },
			http.StatusForbidden,
		},
		{"the sim", good, header("Origin", "coui://html_ui"), http.StatusForbidden},
		{"another site", good, header("Sec-Fetch-Site", "cross-site"), http.StatusForbidden},
		{
			"another port of the PC",
			good,
			header("Sec-Fetch-Site", "same-site"),
			http.StatusForbidden,
		},
		{"without the header", good, header("Skydemonconnect-Window", ""), http.StatusForbidden},
		{
			"a GET", good, func(r *http.Request) { r.Method = http.MethodGet },
			http.StatusMethodNotAllowed,
		},
		{
			"a preflight", good, func(r *http.Request) { r.Method = http.MethodOptions },
			http.StatusMethodNotAllowed,
		},
		{"a form", good, header("Content-Type", "text/plain"), http.StatusUnsupportedMediaType},
		{"no type", good, header("Content-Type", ""), http.StatusUnsupportedMediaType},
		{
			"too large", strings.Repeat(" ", 4096) + good, nil,
			http.StatusRequestEntityTooLarge,
		},
		{
			"too large, untold", strings.Repeat(" ", 4096) + good,
			func(r *http.Request) { r.ContentLength = -1 }, http.StatusBadRequest,
		},
	}
}

// Only the page itself may send a tap, one of those there are.
func TestTapRefused(t *testing.T) {
	t.Parallel()

	good := tapOf(tapID(1), "sendNewest")

	for _, tc := range append(refusedPosts(good), []refusedPost{
		{"nothing", "", nil, http.StatusBadRequest},
		{"no tap", "null", nil, http.StatusBadRequest},
		{"two", good + good, nil, http.StatusBadRequest},
		{"not one of the taps", tapOf(tapID(1), "leaveFlight"), nil, http.StatusBadRequest},
		{"no name", tapOf(tapID(1), ""), nil, http.StatusBadRequest},
		{"no ID", tapOf("", "tune"), nil, http.StatusBadRequest},
		{"an ID of markup", tapOf("<b>00000000", "tune"), nil, http.StatusBadRequest},
		{
			"a value of its own", `{"id":"0000-0001","do":"tune","var":"K:TOGGLE"}`, nil,
			http.StatusBadRequest,
		},
	}...) {
		w := shown(t)

		rec := tap(t, w, tc.body, tc.change)
		if rec.Code != tc.want || rec.Header().Get("Access-Control-Allow-Origin") != "" {
			t.Errorf("%s: %d %s, headers %v, want %d",
				tc.name, rec.Code, rec.Body, rec.Header(), tc.want)
		}
	}
}

// A tap goes to the EFB app with the answer to its next hand-over, as the
// page sent it, once, and the page is told that it did. Sent again, as a
// browser may whose connection broke, it stays the one.
func TestTapFetched(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		w := shown(t)

		first := tapping(t, w, tapID(1), "sendNewest")
		again := tapping(t, w, tapID(1), "sendNewest")
		second := tapping(t, w, tapID(2), "tune")

		time.Sleep(time.Second)

		rec := answered(t, w, proven(w, 2, `{}`))

		want := `{"taps":[` + tapOf(tapID(1), "sendNewest") + "," + tapOf(tapID(2), "tune") + "]}"
		if rec.Code != http.StatusOK || rec.Body.String() != want {
			t.Errorf("handed over: %d %s, want %s", rec.Code, rec.Body, want)
		}

		for _, status := range []<-chan int{first, again, second} {
			if got := <-status; got != http.StatusNoContent {
				t.Errorf("the page is told %d", got)
			}
		}

		// Again, once it was fetched: told so at once, and not handed out.
		if got := <-tapping(t, w, tapID(1), "sendNewest"); got != http.StatusNoContent {
			t.Errorf("sent again after: %d", got)
		}

		time.Sleep(time.Second)

		if ids := fetched(t, w, proven(w, 3, `{}`)); ids != nil {
			t.Errorf("handed out again: %v", ids)
		}
	})
}

// A tap the EFB app doesn't fetch within five seconds, e.g. as the sim is
// paused, is dropped for good, and the page is told.
func TestTapDropped(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		w := shown(t)

		start := time.Now()

		if got := <-tapping(t, w, tapID(1), "sendNewest"); got != http.StatusGatewayTimeout {
			t.Errorf("not fetched: %d", got)
		}

		if waited := time.Since(start); waited != 5*time.Second {
			t.Errorf("told after %v", waited)
		}

		if got := <-tapping(t, w, tapID(1), "sendNewest"); got != http.StatusGatewayTimeout {
			t.Errorf("sent again: %d", got)
		}

		ask(t, w)

		if ids := fetched(t, w, proven(w, 2, `{}`)); ids != nil {
			t.Errorf("handed out after all: %v", ids)
		}
	})
}

// No tap waits where the page shown isn't the EFB app's of now: before its
// first, once it stopped, or once the window closed.
func TestTapNotShown(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		w := newWindow(t)
		if rec := tap(t, w, tapOf(tapID(1), "tune"), nil); rec.Code != http.StatusConflict {
			t.Errorf("without a window: %d", rec.Code)
		}

		ask(t, w)

		if rec := tap(t, w, tapOf(tapID(1), "tune"), nil); rec.Code != http.StatusConflict {
			t.Errorf("before the first page: %d", rec.Code)
		}

		hand(t, w, proven(w, 1, `{}`))

		for range 10 {
			time.Sleep(time.Second)
			ask(t, w)
		}

		if rec := tap(t, w, tapOf(tapID(1), "tune"), nil); rec.Code != http.StatusConflict {
			t.Errorf("once the EFB app stopped: %d", rec.Code)
		}

		hand(t, w, proven(w, 2, `{}`))
		time.Sleep(5 * time.Second)

		if rec := tap(t, w, tapOf(tapID(1), "tune"), nil); rec.Code != http.StatusConflict {
			t.Errorf("once the window closed: %d", rec.Code)
		}
	})
}

// No more than four taps wait, of all windows together, nor come within a
// second.
func TestTooManyTaps(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		w := shown(t)
		waiting := make([]<-chan int, 0, 4)

		for n := range 4 {
			waiting = append(waiting, tapping(t, w, tapID(n), "tune"))
		}

		tooMany := func(when string) {
			t.Helper()

			rec := tap(t, w, tapOf(tapID(5), "tune"), nil)
			if rec.Code != http.StatusTooManyRequests {
				t.Errorf("%s: %d", when, rec.Code)
			}
		}
		tooMany("four wait")

		time.Sleep(500 * time.Millisecond)

		if ids := fetched(t, w, proven(w, 2, `{}`)); len(ids) != 4 {
			t.Errorf("handed out %v", ids)
		}

		for _, status := range waiting {
			<-status
		}

		tooMany("four came within the second")
		time.Sleep(500 * time.Millisecond)

		last := tapping(t, w, tapID(5), "tune")

		if ids := fetched(t, w, proven(w, 3, `{}`)); !slices.Equal(ids, []string{tapID(5)}) {
			t.Errorf("handed out %v", ids)
		}

		<-last

		// Those dropped don't wait any more.
		time.Sleep(time.Second)

		for n := range 4 {
			waiting[n] = tapping(t, w, tapID(6+n), "tune")
		}

		for _, status := range waiting {
			<-status
		}

		ask(t, w)

		last = tapping(t, w, tapID(10), "tune")

		if ids := fetched(t, w, proven(w, 4, `{}`)); !slices.Equal(ids, []string{tapID(10)}) {
			t.Errorf("handed out after those dropped: %v", ids)
		}

		<-last
	})
}

// Of two tablets, or two EFB apps, the one whose page is shown gets the
// taps: never the other, nor both. Once it stopped, a tap still waiting
// goes to the other, which finds it drawn for another, see window.js.
func TestTapOneTablet(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		w := shown(t)
		second := func(n int) *handed {
			h := proven(w, n, `{}`)
			h.id = "tablet2"

			return h
		}
		status := tapping(t, w, tapID(1), "sendNewest")

		time.Sleep(time.Second)

		if rec := answered(t, w, second(1)); rec.Code != http.StatusConflict ||
			strings.Contains(rec.Body.String(), tapID(1)) {
			t.Errorf("the other tablet's: %d %s", rec.Code, rec.Body)
		}

		// Nor one that isn't proven, nor for a window before.
		unproven, before := proven(w, 2, `{}`), proven(w, 2, `{}`)
		unproven.token, before.challenge = "another", "before"

		for _, h := range []*handed{unproven, before} {
			if rec := answered(t, w, h); rec.Code < http.StatusBadRequest ||
				strings.Contains(rec.Body.String(), tapID(1)) {
				t.Errorf("not the app's: %d %s", rec.Code, rec.Body)
			}
		}

		if ids := fetched(t, w, proven(w, 2, `{}`)); !slices.Equal(ids, []string{tapID(1)}) {
			t.Errorf("the one shown got %v", ids)
		}

		if got := <-status; got != http.StatusNoContent {
			t.Errorf("the page is told %d", got)
		}

		for range 10 {
			time.Sleep(time.Second)
			ask(t, w)
		}

		if ids := fetched(t, w, second(2)); ids != nil {
			t.Errorf("the other got it too: %v", ids)
		}
	})
}

// A tap dropped is answered over a real connection too, whose request's
// time is over by then.
func TestTapDroppedServed(t *testing.T) {
	t.Parallel()

	w := shown(t)

	l, err := new(net.ListenConfig).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(t.Context())
	ended := make(chan error, 1)

	go func() { ended <- w.Serve(ctx, l) }()

	for range 2 {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodPost,
			"http://"+l.Addr().String()+"/tap", strings.NewReader(tapOf(tapID(1), "tune")))
		if err != nil {
			t.Fatal(err)
		}

		req.Host = efbwindow.Host
		req.Header.Set("Origin", own)
		req.Header.Set("Skydemonconnect-Window", "1")
		req.Header.Set("Content-Type", "application/json")

		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}

		_ = resp.Body.Close()

		if resp.StatusCode != http.StatusGatewayTimeout {
			t.Errorf("answered %d", resp.StatusCode)
		}
	}

	cancel()

	err = <-ended
	if err != nil {
		t.Errorf("ended: %v", err)
	}
}
