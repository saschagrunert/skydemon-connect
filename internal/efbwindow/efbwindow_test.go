package efbwindow_test

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"testing/fstest"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/efbwindow"
	"github.com/saschagrunert/skydemon-connect/internal/plugin"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

const (
	token    = "the token"
	pluginID = "0123456789abcdef"
	tablet   = "tablet1"
	own      = "http://" + efbwindow.Host
)

// newWindow is a Window with the EFB app's files, as built in.
func newWindow(t *testing.T) *efbwindow.Window {
	t.Helper()

	return newWindowWith(t, func(*efbwindow.Config) {})
}

// newWindowWith is newWindow, with change made to its Config.
func newWindowWith(t *testing.T, change func(*efbwindow.Config)) *efbwindow.Window {
	t.Helper()

	app, err := plugin.EFBApp()
	if err != nil {
		t.Fatal(err)
	}

	files, err := efbwindow.NewFiles(app)
	if err != nil {
		t.Fatal(err)
	}

	cfg := efbwindow.Config{
		Log: testutil.Log(t), Plugin: pluginID, Files: files,
		Pinned: func() bool { return false },
	}
	change(&cfg)

	return efbwindow.New(cfg)
}

// request is the page's GET of path, with change made to it.
func request(
	t *testing.T,
	w http.Handler,
	path string,
	change func(*http.Request),
) *httptest.ResponseRecorder {
	t.Helper()

	req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, own+path, nil)
	req.Header.Set("Sec-Fetch-Site", "same-origin")
	req.Header.Set("Skydemonconnect-Window", "1")

	if change != nil {
		change(req)
	}

	rec := httptest.NewRecorder()
	w.ServeHTTP(rec, req)

	return rec
}

// ask is what the page is told as it asks, and the page it gets, "" for
// none.
func ask(t *testing.T, w http.Handler) (string, string) {
	t.Helper()

	rec := request(t, w, "/state?after=", nil)
	if rec.Code != http.StatusOK && rec.Code != http.StatusNoContent {
		t.Fatalf("asked: %d %s", rec.Code, rec.Body)
	}

	return rec.Header().Get("Skydemonconnect-News"), rec.Body.String()
}

// handed is a hand-over: what the query says and the body, proven with
// that body, or as sum has it, the SHA-256 of one.
type handed struct {
	token, challenge, id string
	n                    int
	body, sum            string
}

// sumOf is body's SHA-256 in hex.
func sumOf(body string) string {
	sum := sha256.Sum256([]byte(body))

	return hex.EncodeToString(sum[:])
}

// hand is the status of the answer to the hand-over h.
func hand(t *testing.T, w *efbwindow.Window, h *handed) int {
	t.Helper()

	return answered(t, w, h).Code
}

// answered is the answer to the hand-over h.
func answered(t *testing.T, w *efbwindow.Window, h *handed) *httptest.ResponseRecorder {
	t.Helper()

	n, sum := strconv.Itoa(h.n), h.sum
	if sum == "" {
		sum = sumOf(h.body)
	}

	query := url.Values{
		"window": {h.challenge}, "id": {h.id}, "n": {n},
		"body": {sum}, "by": {efbwindow.Proof(h.token, h.challenge, h.id, n, sum)},
	}

	req := httptest.NewRequestWithContext(t.Context(), http.MethodPost,
		"http://127.0.0.1:49080/efb-page?"+query.Encode(), strings.NewReader(h.body))
	rec := httptest.NewRecorder()
	w.Handler(token).ServeHTTP(rec, req)

	return rec
}

// A hand-over's proof is what the EFB app makes, see efb-window.test.js,
// and starts as no proof the route server makes of its answers can.
func TestProof(t *testing.T) {
	t.Parallel()

	mac := hmac.New(sha256.New, []byte(token))
	_, _ = io.WriteString(mac, "/efb-page\nc1\ntablet1\n7\n"+sumOf("{}"))

	want := hex.EncodeToString(mac.Sum(nil))
	if got := efbwindow.Proof(token, "c1", tablet, "7", sumOf("{}")); got != want {
		t.Errorf("proof %s, want %s", got, want)
	}
}

// proven is the EFB app's n-th hand-over of body for the window open.
func proven(w *efbwindow.Window, n int, body string) *handed {
	return &handed{
		token: token, challenge: w.Challenge(pluginID), id: tablet, n: n, body: body,
	}
}

// The page's files are served as they are, the EFB app's script without a
// token or an ID, under a policy that lets the page load these alone.
func TestFiles(t *testing.T) {
	t.Parallel()

	w := newWindow(t)

	for path, want := range map[string]string{
		"/":                   "text/html; charset=utf-8",
		"/page.css":           "text/css; charset=utf-8",
		"/page.js":            "text/javascript; charset=utf-8",
		"/SkyDemonConnect.js": "text/javascript; charset=utf-8",
		"/icon.svg":           "image/svg+xml",
	} {
		rec := request(t, w, path, nil)
		h := rec.Header()

		if rec.Code != http.StatusOK || h.Get("Content-Type") != want || rec.Body.Len() == 0 {
			t.Errorf("%s: %d %s, %d bytes", path, rec.Code, h.Get("Content-Type"), rec.Body.Len())
		}

		if !strings.HasPrefix(h.Get("Content-Security-Policy"), "default-src 'none'; ") ||
			strings.Contains(h.Get("Content-Security-Policy"), "unsafe") ||
			h.Get("Access-Control-Allow-Origin") != "" ||
			h.Get("X-Content-Type-Options") != "nosniff" ||
			h.Get("Cache-Control") != "no-store" ||
			h.Get("Cross-Origin-Resource-Policy") != "same-origin" {
			t.Errorf("%s: headers %v", path, h)
		}
	}

	script := request(t, w, "/SkyDemonConnect.js", nil).Body.String()
	if !strings.Contains(script, `"@SKYDEMON_CONNECT_TOKEN@"`) ||
		strings.Contains(script, plugin.ID()) {
		t.Error("the script served has a token or an ID")
	}
}

// Everything but the page's own requests is refused, and no window opens
// by it.
func TestRefused(t *testing.T) {
	t.Parallel()

	const state = "/state?after="

	header := func(name, value string) func(*http.Request) {
		return func(r *http.Request) { r.Header.Set(name, value) }
	}
	host := func(host string) func(*http.Request) {
		return func(r *http.Request) { r.Host = host }
	}

	for _, tc := range []struct {
		name, path string
		change     func(*http.Request)
		want       int
	}{
		{"another host", "/", host("example.com:49081"), http.StatusForbidden},
		{"by the address", "/", host("127.0.0.1:49081"), http.StatusForbidden},
		{"another port", state, host("localhost:49080"), http.StatusForbidden},
		{"no port", state, host("localhost"), http.StatusForbidden},
		{"a web page", state, header("Origin", "https://example.com"), http.StatusForbidden},
		{"no origin of its own", state, header("Origin", "null"), http.StatusForbidden},
		{"another port's page", state, header("Origin", "http://localhost:8080"), http.StatusForbidden},
		{"the sim", state, header("Origin", "coui://html_ui"), http.StatusForbidden},
		{"another site", state, header("Sec-Fetch-Site", "cross-site"), http.StatusForbidden},
		{"another port of the PC", state, header("Sec-Fetch-Site", "same-site"), http.StatusForbidden},
		{"typed in", state, header("Sec-Fetch-Site", "none"), http.StatusForbidden},
		{"without the header", state, header("Skydemonconnect-Window", ""), http.StatusForbidden},
		{
			"the script of another site", "/SkyDemonConnect.js",
			header("Sec-Fetch-Site", "cross-site"),
			http.StatusForbidden,
		},
		{"in a page of another site", "/", func(r *http.Request) {
			r.Header.Set("Sec-Fetch-Site", "cross-site")
			r.Header.Set("Sec-Fetch-Dest", "iframe")
		}, http.StatusForbidden},
		{
			"a POST", state, func(r *http.Request) { r.Method = http.MethodPost },
			http.StatusMethodNotAllowed,
		},
		{
			"a preflight", state, func(r *http.Request) { r.Method = http.MethodOptions },
			http.StatusMethodNotAllowed,
		},
		{"a body", state, func(r *http.Request) { r.ContentLength = 1 }, http.StatusBadRequest},
		{"no such file", "/route", nil, http.StatusNotFound},
		{"above the files", "/../go.mod", nil, http.StatusNotFound},
	} {
		w := newWindow(t)

		rec := request(t, w, tc.path, tc.change)
		if rec.Code != tc.want || rec.Header().Get("Access-Control-Allow-Origin") != "" {
			t.Errorf("%s: %d %s, headers %v, want %d",
				tc.name, rec.Code, rec.Body, rec.Header(), tc.want)
		}

		if w.Challenge(pluginID) != "" {
			t.Errorf("%s: opened a window", tc.name)
		}
	}
}

// The page opens as the pilot does it, by a bookmark, typing its address or
// loading it again, and not as another site does, in a window of its own
// that would place the buttons under their next click.
func TestOpened(t *testing.T) {
	t.Parallel()

	for site, want := range map[string]int{
		"none": http.StatusOK, "same-origin": http.StatusOK, "": http.StatusOK,
		"cross-site": http.StatusForbidden, "same-site": http.StatusForbidden,
	} {
		rec := request(t, newWindow(t), "/", func(r *http.Request) {
			r.Header.Set("Sec-Fetch-Site", site)
			r.Header.Set("Sec-Fetch-Dest", "document")
		})
		if rec.Code != want {
			t.Errorf("%q: %d %s, want %d", site, rec.Code, rec.Body, want)
		}

		if says := strings.Contains(rec.Body.String(), "type http://localhost:49081/ in"); says !=
			(want != http.StatusOK) {
			t.Errorf("%q: says how to open it %v: %s", site, says, rec.Body)
		}
	}
}

// The EFB app is told of a window while its page asks, and what it hands
// over is shown for as long as it does; without it, the page is told what
// is missing.
func TestShown(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		w := newWindow(t)

		tells := func(news, page string) {
			t.Helper()

			if gotNews, gotPage := ask(t, w); gotNews != news || gotPage != page {
				t.Fatalf("told %s %s, want %s %s", gotNews, gotPage, news, page)
			}
		}

		if w.Challenge(pluginID) != "" {
			t.Fatal("open before the page asked")
		}

		tells("waiting", "")

		first := w.Challenge(pluginID)
		if first == "" {
			t.Fatal("none open once the page asked")
		}

		if code := hand(t, w, proven(w, 1, `{"a":1}`)); code != http.StatusNoContent {
			t.Fatalf("handed over: %d", code)
		}

		tells("page", `{"a":1}`)

		// The page has it already: it isn't sent again. By the build of the
		// page's files, one of before an update loads itself again.
		rec := request(t, w, "/state?after=1", nil)
		if rec.Header().Get("Skydemonconnect-Build") == "" {
			t.Error("told without the build")
		}

		if rec.Code != http.StatusNoContent || rec.Header().Get("Skydemonconnect-News") != "page" {
			t.Errorf("sent again: %d %v", rec.Code, rec.Header())
		}

		// The EFB app stops: after ten seconds the page is told.
		for range 9 {
			time.Sleep(time.Second)
			tells("page", `{"a":1}`)
		}

		time.Sleep(time.Second)
		tells("none", "")

		// The window closed, and another opened: what was for the one before
		// is refused.
		time.Sleep(5 * time.Second)

		if w.Challenge(pluginID) != "" {
			t.Error("still open 5 s after the page asked last")
		}

		tells("waiting", "")

		late := proven(w, 2, `{"a":2}`)
		late.challenge = first

		if code := hand(t, w, late); code != http.StatusGone {
			t.Errorf("for the window before: %d", code)
		}

		if code := hand(t, w, proven(w, 3, `{"a":3}`)); code != http.StatusNoContent {
			t.Errorf("for the new window: %d", code)
		}

		tells("page", `{"a":3}`)
	})
}

// An EFB app of before an update asks for the route with another plugin's
// ID: it isn't told of the window, so that it hands nothing over, and MSFS
// is to be restarted. One of this version that hands nothing over, or asks
// again after a while, tells no such thing.
func TestOtherVersion(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		w := newWindow(t)
		ask(t, w)

		if w.Challenge("fedcba9876543210") != "" {
			t.Error("a window told")
		}

		if news, _ := ask(t, w); news != "other" {
			t.Errorf("another version told as %s", news)
		}

		// MSFS restarted: the right one's page takes its place at once.
		if code := hand(t, w, proven(w, 1, `{}`)); code != http.StatusNoContent {
			t.Errorf("handed over: %d", code)
		}

		if news, _ := ask(t, w); news != "page" {
			t.Errorf("the right one told as %s", news)
		}
	})

	synctest.Test(t, func(t *testing.T) {
		w := newWindow(t)

		for i := range 60 {
			want := "none"
			if i < 10 {
				want = "waiting"
			}

			if news, _ := ask(t, w); news != want {
				t.Fatalf("after %d s told %s, want %s", i, news, want)
			}

			// Not asked for 25 s, as between two flights.
			if i < 20 || i > 45 {
				w.Challenge(pluginID)
			}

			time.Sleep(time.Second)
		}
	})
}

// Why the EFB app can't hand its page over is told at once and for as long
// as it lasts, but never in place of a page that comes, nor of another
// version's EFB app, but that this one isn't updated with the routes off.
func TestObstacle(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		obstacle efbwindow.Obstacle
		// first is told as the window opens, then after a while without the
		// EFB app, and other of another version's.
		first, then, other string
	}{
		{efbwindow.None, "waiting", "none", "other"},
		{efbwindow.Restart, "restart", "restart", "other"},
		{efbwindow.SeeTray, "tray", "tray", "other"},
		{efbwindow.RoutesOff, "waiting", "none", "off"},
	} {
		synctest.Test(t, func(t *testing.T) {
			w := newWindowWith(t, func(cfg *efbwindow.Config) {
				cfg.Obstacle = func() efbwindow.Obstacle { return tc.obstacle }
			})
			tells := func(want string) {
				t.Helper()

				if news, _ := ask(t, w); news != want {
					t.Errorf("%v: told %s, want %s", tc.obstacle, news, want)
				}
			}

			tells(tc.first)

			for range 12 {
				time.Sleep(time.Second)
				w.Challenge(pluginID)
				ask(t, w)
			}

			tells(tc.then)
			w.Challenge("fedcba9876543210")
			tells(tc.other)

			if code := hand(t, w, proven(w, 1, `{}`)); code != http.StatusNoContent {
				t.Errorf("handed over: %d", code)
			}

			tells("page")
		})
	}
}

// A hand-over that isn't the proven, next one of the EFB app for the
// window open is refused, and what is shown stays.
func TestHandoverRefused(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name   string
		change func(*handed)
		// after is how long after the one before it comes.
		after time.Duration
		want  int
	}{
		{"another token", func(h *handed) { h.token = "another" }, time.Second, http.StatusForbidden},
		{"no token", func(h *handed) { h.token = "" }, time.Second, http.StatusForbidden},
		{"another window", func(h *handed) { h.challenge = "x" }, time.Second, http.StatusGone},
		{"no window", func(h *handed) { h.challenge = "" }, time.Second, http.StatusGone},
		{"sent again", func(h *handed) { h.n = 5 }, time.Second, http.StatusConflict},
		{"an older one", func(h *handed) { h.n = 4 }, time.Second, http.StatusConflict},
		{"another tablet", func(h *handed) { h.id = "tablet2" }, time.Second, http.StatusConflict},
		{"no tablet", func(h *handed) { h.id = "" }, time.Second, http.StatusConflict},
		{
			"a long ID", func(h *handed) { h.id = strings.Repeat("a", 65) }, time.Second,
			http.StatusConflict,
		},
		{
			"another page than proven", func(h *handed) { h.sum = sumOf(`{"a":7}`) }, time.Second,
			http.StatusForbidden,
		},
		{"too soon", func(*handed) {}, 200 * time.Millisecond, http.StatusTooManyRequests},
		{"too large", func(h *handed) {
			h.body = `{"a":"` + strings.Repeat("a", efbwindow.MaxPage) + `"}`
		}, time.Second, http.StatusRequestEntityTooLarge},
		{
			"not JSON", func(h *handed) { h.body = "{<b>" }, time.Second,
			http.StatusUnprocessableEntity,
		},
		{
			"no object", func(h *handed) { h.body = `"a"` }, time.Second,
			http.StatusUnprocessableEntity,
		},
		{"nothing", func(h *handed) { h.body = "" }, time.Second, http.StatusUnprocessableEntity},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			synctest.Test(t, func(t *testing.T) {
				w := newWindow(t)
				ask(t, w)

				if code := hand(t, w, proven(w, 5, `{"a":5}`)); code != http.StatusNoContent {
					t.Fatalf("the first: %d", code)
				}

				time.Sleep(tc.after)

				h := proven(w, 6, `{"a":6}`)
				tc.change(h)

				if code := hand(t, w, h); code != tc.want {
					t.Errorf("answered %d, want %d", code, tc.want)
				}

				if news, page := ask(t, w); news != "page" || page != `{"a":5}` {
					t.Errorf("shows %s %.20s", news, page)
				}
			})
		})
	}
}

// Without a token of the plugin installed, no hand-over is taken, though
// proven with none.
func TestNoToken(t *testing.T) {
	t.Parallel()

	w := newWindow(t)
	ask(t, w)

	challenge, sum := w.Challenge(pluginID), sumOf("{}")
	query := url.Values{
		"window": {challenge}, "id": {tablet}, "n": {"1"}, "body": {sum},
		"by": {efbwindow.Proof("", challenge, tablet, "1", sum)},
	}

	rec := httptest.NewRecorder()
	w.Handler("").ServeHTTP(rec, httptest.NewRequestWithContext(t.Context(), http.MethodPost,
		"/efb-page?"+query.Encode(), strings.NewReader("{}")))

	if rec.Code != http.StatusForbidden {
		t.Errorf("answered %d", rec.Code)
	}
}

// Of two tablets, the first is shown until it stops, then the other.
func TestSecondTablet(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		w := newWindow(t)
		ask(t, w)
		hand(t, w, proven(w, 1, `{"a":1}`))

		for i := range 12 {
			time.Sleep(time.Second)
			ask(t, w)

			second := proven(w, i+1, `{"b":1}`)
			second.id = "tablet2"

			want := http.StatusConflict
			if i >= 9 {
				want = http.StatusNoContent
			}

			if code := hand(t, w, second); code != want {
				t.Errorf("after %d s: %d, want %d", i+1, code, want)
			}
		}
	})
}

// A page that asks without pause is answered 20 times a second.
func TestAskedTooOften(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		w := newWindow(t)

		for i := range 25 {
			want := http.StatusNoContent
			if i >= 20 {
				want = http.StatusTooManyRequests
			}

			if rec := request(t, w, "/state?after=", nil); rec.Code != want {
				t.Errorf("ask %d: %d, want %d", i+1, rec.Code, want)
			}
		}

		time.Sleep(time.Second)
		ask(t, w)
	})
}

// Missing files of the EFB app are told, not served as none.
func TestNewFilesMissing(t *testing.T) {
	t.Parallel()

	_, err := efbwindow.NewFiles(fstest.MapFS{})
	if err == nil {
		t.Error("files without the EFB app's")
	}
}

// Serve answers on each of its listeners, until its context is done, and
// tells of one that failed.
func TestServe(t *testing.T) {
	t.Parallel()

	listen := func() net.Listener {
		l, err := new(net.ListenConfig).Listen(t.Context(), "tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}

		return l
	}

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()

	first, second := listen(), listen()
	ended := make(chan error, 1)

	go func() { ended <- newWindow(t).Serve(ctx, first, second) }()

	for _, l := range []net.Listener{first, second} {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodGet,
			"http://"+l.Addr().String()+"/", http.NoBody)
		if err != nil {
			t.Fatal(err)
		}

		req.Host = efbwindow.Host

		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}

		body, err := io.ReadAll(resp.Body)
		_ = resp.Body.Close()

		if err != nil || resp.StatusCode != http.StatusOK ||
			!strings.Contains(string(body), "<title>SkyDemonConnect</title>") {
			t.Errorf("%s: %d %v", l.Addr(), resp.StatusCode, err)
		}
	}

	cancel()

	err := <-ended
	if err != nil {
		t.Errorf("ended: %v", err)
	}

	closed := listen()
	_ = closed.Close()

	err = newWindow(t).Serve(t.Context(), listen(), closed)
	if err == nil {
		t.Error("a listener that failed isn't told")
	}
}

// closes has the page ask, at URL, or at MSFSURL as with tells, and reports
// whether it is told to close its window, which goes with no news.
func closes(t *testing.T, w *efbwindow.Window, with bool) bool {
	t.Helper()

	target := "/state?after="

	if with {
		_, query, _ := strings.Cut(efbwindow.MSFSURL, "?")
		target += "&" + query
	}

	h := request(t, w, target, nil).Header()
	told := h.Get("Skydemonconnect-Close") != ""

	if news := h.Get("Skydemonconnect-News"); told && news != "none" {
		t.Errorf("told to close: news %q", news)
	}

	return told
}

// Once MSFS closed, the window opened as it started is told to close, and
// none is open then; the pilot's isn't, nor one opened as MSFS starts again.
func TestMSFSClosed(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		w := newWindow(t)
		learned := func(told <-chan struct{}) bool {
			select {
			case <-told:
				return true
			default:
				return false
			}
		}

		if w.Opened() || !learned(w.MSFSClosed()) {
			t.Error("none open: opened, or waited for")
		}

		w.MSFSStarted()

		if closes(t, w, true) || !w.Opened() {
			t.Error("closed while MSFS runs")
		}

		told := w.MSFSClosed()

		// Twice, as where the browser leaves it open.
		if learned(told) || !closes(t, w, true) || !closes(t, w, true) || !learned(told) {
			t.Error("not told to close, or nobody learned of it")
		}

		if w.Opened() {
			t.Error("the window told to close is open")
		}

		w.MSFSStarted()

		if closes(t, w, true) {
			t.Error("closed as MSFS runs again")
		}

		told = w.MSFSClosed()

		if closes(t, w, false) || learned(told) || !w.Opened() {
			t.Error("the pilot's window closed")
		}
	})
}

// A window is open for a few seconds after its page asked last: a browser
// has it ask once a second at least.
func TestOpenedWhileAsked(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		for _, with := range []bool{false, true} {
			w := newWindow(t)
			closes(t, w, with)
			time.Sleep(4 * time.Second)

			if !w.Opened() {
				t.Errorf("with MSFS %v: isn't open after 4 s", with)
			}

			time.Sleep(2 * time.Second)

			if w.Opened() {
				t.Errorf("with MSFS %v: open after 6 s", with)
			}
		}
	})
}

// The EFB app hands its earlier flights over once for a window, and says after
// that they are the same: the page gets them each time. Without them, for
// another window or of another tablet, they are refused, so that the app hands
// them over again.
func TestSameEarlier(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		w := newWindow(t)
		ask(t, w)

		n := 0
		hands := func(id, body, page string, want int) {
			t.Helper()

			n++

			h := proven(w, n, body)
			h.id = id

			if code := hand(t, w, h); code != want {
				t.Fatalf("%s: %d, want %d", body, code, want)
			}

			if _, got := ask(t, w); got != page {
				t.Fatalf("%s: shown %s, want %s", body, got, page)
			}

			time.Sleep(time.Second)
		}

		hands(tablet, `{"a":1,"earlier":null}`, "", http.StatusUnprocessableEntity)
		hands(tablet, `{"a":2,"earlier":[{"b":"}"}]}`, `{"a":2,"earlier":[{"b":"}"}]}`,
			http.StatusNoContent)

		for range 2 {
			hands(tablet, `{"a":3,"earlier":null}`, `{"a":3,"earlier":[{"b":"}"}]}`,
				http.StatusNoContent)
		}

		hands(tablet, `{"a":4,"earlier":[]}`, `{"a":4,"earlier":[]}`, http.StatusNoContent)
		hands(tablet, `{"a":5,"earlier":null}`, `{"a":5,"earlier":[]}`, http.StatusNoContent)

		// Another tablet, once the first hands nothing over.
		for range 10 {
			time.Sleep(time.Second)
			ask(t, w)
		}

		hands("tablet2", `{"a":6,"earlier":null}`, "", http.StatusUnprocessableEntity)

		// Another window.
		hands(tablet, `{"a":7,"earlier":[7]}`, `{"a":7,"earlier":[7]}`, http.StatusNoContent)
		time.Sleep(5 * time.Second)
		// Which shows the last page until the next comes.
		ask(t, w)
		hands(tablet, `{"a":8,"earlier":null}`, `{"a":7,"earlier":[7]}`,
			http.StatusUnprocessableEntity)
	})
}
