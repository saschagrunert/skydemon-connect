package efbwindow

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Host is the page's host, which each request must name: a name that
// points here, e.g. by DNS rebinding, gives itself away by another. The
// port is the page's own, next to the route server's.
const Host = "localhost:49081"

// URL is where the page is, in any browser on this PC.
const URL = "http://" + Host + "/"

// Addrs are where the page is served: on both of the PC's own addresses,
// as a browser may take localhost for either.
func Addrs() []string { return []string{"127.0.0.1:49081", "[::1]:49081"} }

// The page asks statePath for what it is to show, with askHeader, which a
// page of another site can't send, as with a tap, see tapPath; afterParam
// is the number of the page it has, told in numberHeader with each new
// one. newsHeader is the news, and buildHeader the build of the page's
// files, by which a page of before an update loads itself anew.
const (
	statePath    = "/state"
	askHeader    = "Skydemonconnect-Window"
	afterParam   = "after"
	newsHeader   = "Skydemonconnect-News"
	numberHeader = "Skydemonconnect-Page"
	buildHeader  = "Skydemonconnect-Build"
)

const (
	// policy lets the page run and load its own files alone, and be in no
	// other page.
	policy = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; " +
		"connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
	// asksPerSecond is how often the page is answered at most, a few
	// windows' together.
	asksPerSecond = 20
	// The bounds of a request, and how long the answers being given have
	// as the server stops.
	readHeaderTimeout = 5 * time.Second
	writeTimeout      = 30 * time.Second
	idleTimeout       = 60 * time.Second
	maxHeaderBytes    = 16 << 10
	shutdownFor       = time.Second
)

// ServeHTTP answers the page's requests: GETs of its files, and of what
// it is to show, and POSTs of the taps on it and of its pin; and the
// browser's of an address of LeadTo. Anything else
// is refused, see refusal: other hosts and methods, a body elsewhere, and
// pages of other sites, which get no CORS header either.
func (w *Window) ServeHTTP(out http.ResponseWriter, r *http.Request) {
	h := out.Header()
	h.Set("Content-Security-Policy", policy)
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Cache-Control", "no-store")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("Cross-Origin-Opener-Policy", "same-origin")
	h.Set("Cross-Origin-Resource-Policy", "same-origin")

	if status, why := refusal(r); status != 0 {
		h.Set("Connection", "close")
		http.Error(out, why, status)

		return
	}

	switch r.URL.Path {
	case statePath:
		w.serveState(out, r)

		return
	case tapPath:
		w.serveTap(out, r)

		return
	case pinPath:
		w.servePin(out, r)

		return
	}

	if strings.HasPrefix(r.URL.Path, leadPath) {
		w.serveLead(out, r)

		return
	}

	f, ok := w.cfg.Files.files[r.URL.Path]
	if !ok {
		http.NotFound(out, r)

		return
	}

	h.Set("Content-Type", f.contentType)
	// To a browser gone, there is nothing to tell.
	_, _ = out.Write(f.content)
}

// refusal is the status of the answer to r where it is refused, and why:
// 0 for one of the page's own. The page itself may be opened by the pilot,
// e.g. by a bookmark or typing its address, not by a page of another site:
// that could place its buttons under the pilot's next click, e.g. in a
// window it opens as they double-click.
func refusal(r *http.Request) (int, string) {
	switch {
	case r.Host != Host:
		return http.StatusForbidden, "SkyDemonConnect's page is at " + URL
	case !ofPage(r) && r.URL.Path == "/":
		return http.StatusForbidden, "SkyDemonConnect's page doesn't open from another page: " +
			"type " + URL + " in the address bar"
	case !ofPage(r):
		return http.StatusForbidden, "forbidden"
	case r.URL.Path == tapPath, r.URL.Path == pinPath:
		return refusedPost(r)
	case r.Method != http.MethodGet:
		return http.StatusMethodNotAllowed, "method not allowed"
	case r.ContentLength != 0:
		return http.StatusBadRequest, "no body expected"
	}

	return 0, ""
}

// opened reports whether the pilot, or another program for them, opens path in
// the browser: the page, or an address of LeadTo.
func opened(path string) bool { return path == "/" || strings.HasPrefix(path, leadPath) }

// ofPage reports whether r is of the page itself, as far as its headers
// tell, or opens it: "none" is the browser's word for one no page asked for.
func ofPage(r *http.Request) bool {
	origin, site := r.Header.Get("Origin"), r.Header.Get("Sec-Fetch-Site")
	asks := r.URL.Path == statePath || r.URL.Path == tapPath || r.URL.Path == pinPath

	return (origin == "" || origin == "http://"+Host) &&
		(site == "" || site == "same-origin" || site == "none" && opened(r.URL.Path)) &&
		(!asks || r.Header.Get(askHeader) == "1")
}

// serveState answers what the page is to show, see ask: the page as the
// EFB app handed it over, unless it is the one the page has, else 204; or
// that its window is to close, see MSFSClosed. Each tells whether that
// window is kept on top, see pinPath.
func (w *Window) serveState(out http.ResponseWriter, r *http.Request) {
	if w.askedTooOften(time.Now()) {
		http.Error(out, "asked too often", http.StatusTooManyRequests)

		return
	}

	h := out.Header()
	h.Set(buildHeader, w.cfg.Files.build)

	if w.cfg.Pinned() {
		h.Set(pinnedHeader, "1")
	}

	if w.closes(r.URL.Query().Get(withParam) == withMSFS) {
		h.Set(closeHeader, "1")
		h.Set(newsHeader, string(newsNone))
		out.WriteHeader(http.StatusNoContent)

		return
	}

	told, page, number := w.ask()
	h.Set(newsHeader, string(told))

	if page == nil || r.URL.Query().Get(afterParam) == strconv.Itoa(number) {
		out.WriteHeader(http.StatusNoContent)

		return
	}

	h.Set(numberHeader, strconv.Itoa(number))
	h.Set("Content-Type", "application/json")

	_, _ = out.Write(page)
}

// askedTooOften counts what the page asks at now, and the clicks on its
// pin, and reports whether these are more than asksPerSecond.
func (w *Window) askedTooOften(now time.Time) bool {
	w.mu.Lock()
	defer w.mu.Unlock()

	if now.Sub(w.second) >= time.Second {
		w.second, w.asks = now, 0
	}

	w.asks++

	return w.asks > asksPerSecond
}

// Serve serves the page on listeners until ctx is done, or one of them
// fails, and closes them.
func (w *Window) Serve(ctx context.Context, listeners ...net.Listener) error {
	srv := &http.Server{
		Handler:           w,
		ReadHeaderTimeout: readHeaderTimeout,
		ReadTimeout:       readHeaderTimeout,
		WriteTimeout:      writeTimeout,
		IdleTimeout:       idleTimeout,
		MaxHeaderBytes:    maxHeaderBytes,
		ErrorLog:          log.New(logWriter{log: w.cfg.Log}, "", 0),
	}
	failed := make(chan error, len(listeners))

	var serving sync.WaitGroup

	for _, l := range listeners {
		serving.Go(func() { failed <- srv.Serve(l) })
	}

	var err error

	select {
	case <-ctx.Done():
	case err = <-failed:
	}

	stop, cancel := context.WithTimeout(context.WithoutCancel(ctx), shutdownFor)
	defer cancel()

	if srv.Shutdown(stop) != nil {
		_ = srv.Close()
	}

	serving.Wait()

	if err != nil && !errors.Is(err, http.ErrServerClosed) {
		return fmt.Errorf("serve the page: %w", err)
	}

	return nil
}

// logWriter writes what the HTTP server logs to log, after "window: ".
type logWriter struct{ log *log.Logger }

func (w logWriter) Write(p []byte) (int, error) {
	w.log.Print("window: " + strings.TrimSuffix(string(p), "\n"))

	return len(p), nil
}
