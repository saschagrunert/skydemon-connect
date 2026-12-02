package fetch_test

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fetch"
)

// Within takes HTTPS URLs of the domain and its subdomains only, in any
// case.
func TestWithin(t *testing.T) {
	t.Parallel()

	within := fetch.Within("simbrief.com")

	for raw, want := range map[string]bool{
		"https://www.simbrief.com/api/xml.fetcher.php": true,
		"https://simbrief.com/x":                       true,
		"https://WWW.SimBrief.com:443/x":               true,
		"http://www.simbrief.com/x":                    false,
		"https://simbrief.com.example.org/x":           false,
		"https://notsimbrief.com/x":                    false,
		"https://example.org/?simbrief.com":            false,
	} {
		u, err := url.Parse(raw)
		if err != nil {
			t.Fatal(err)
		}

		if got := within(u); got != want {
			t.Errorf("%s: %v", raw, got)
		}
	}
}

// A redirect goes where allowed takes, a few times.
func TestFollow(t *testing.T) {
	t.Parallel()

	follow := fetch.Follow(fetch.Within("geonames.org"))

	for _, tc := range []struct {
		to   string
		via  int
		want error
	}{
		{"https://download.geonames.org/export/dump/AT.zip", 0, nil},
		{"https://geonames.org/AT.zip", 4, nil},
		{"https://download.geonames.org/AT.zip", 5, fetch.ErrTooManyRedirects},
		{"http://download.geonames.org/AT.zip", 0, fetch.ErrOffSite},
		{"https://geonames.org.example.com/AT.zip", 0, fetch.ErrOffSite},
	} {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, tc.to, http.NoBody)
		if err != nil {
			t.Fatal(err)
		}

		err = follow(req, make([]*http.Request, tc.via))
		if !errors.Is(err, tc.want) || (err == nil) != (tc.want == nil) {
			t.Errorf("%s after %d: %v, want %v", tc.to, tc.via, err, tc.want)
		}
	}
}

// Get sends the User-Agent and the fields; a client that follows no
// redirect returns it as the answer; the client's timeout bounds a
// request, the header's timeout the wait for an answer.
func TestGet(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/moved":
			http.Redirect(w, r, "/", http.StatusFound)
		case "/slow":
			<-r.Context().Done()
		default:
			if r.UserAgent() != "Test/1" || r.Header.Get("X-Key") != "k" {
				w.WriteHeader(http.StatusBadRequest)
			}

			_, _ = io.WriteString(w, "answer")
		}
	}))
	t.Cleanup(srv.Close)

	c := fetch.NewClient(10*time.Second, 0, fetch.NoRedirects)

	resp, err := fetch.Get(t.Context(), c, srv.URL, "Test/1", map[string]string{"x-key": "k"})
	if err != nil {
		t.Fatal(err)
	}

	body := string(fetch.ErrBody(resp.Body))
	_ = resp.Body.Close()

	if resp.StatusCode != http.StatusOK || body != "answer" {
		t.Errorf("status %d, body %q", resp.StatusCode, body)
	}

	resp, err = fetch.Get(t.Context(), c, srv.URL+"/moved", "Test/1", nil)
	if err != nil {
		t.Fatalf("redirect: %v", err)
	}

	_ = resp.Body.Close()

	if resp.StatusCode != http.StatusFound {
		t.Errorf("redirect: status %d", resp.StatusCode)
	}

	for name, c := range map[string]*http.Client{
		"timeout":        fetch.NewClient(50*time.Millisecond, 0, nil),
		"header timeout": fetch.NewClient(10*time.Second, 50*time.Millisecond, nil),
	} {
		err = getErr(t, c, srv.URL+"/slow")
		if !fetch.TimedOut(err) || !strings.HasPrefix(err.Error(), "request: ") {
			t.Errorf("%s: %v", name, err)
		}
	}

	err = getErr(t, c, "://")
	if err == nil || fetch.TimedOut(err) {
		t.Errorf("no URL: %v", err)
	}
}

// getErr is the error of fetch.Get of rawURL with c.
func getErr(t *testing.T, c *http.Client, rawURL string) error {
	t.Helper()

	resp, err := fetch.Get(t.Context(), c, rawURL, "Test/1", nil)
	if err == nil {
		_ = resp.Body.Close()
	}

	return err
}

// ErrBody reads up to 64 KiB.
func TestErrBody(t *testing.T) {
	t.Parallel()

	if n := len(fetch.ErrBody(strings.NewReader(strings.Repeat("x", 100<<10)))); n != 64<<10 {
		t.Errorf("%d bytes", n)
	}
}

// A timeout is the context's deadline, the network's or the client's,
// also wrapped; a refused connection isn't.
func TestTimedOut(t *testing.T) {
	t.Parallel()

	for err, want := range map[error]bool{
		fmt.Errorf("request: %w", context.DeadlineExceeded): true,
		&net.OpError{Op: "dial", Err: timeoutError{}}:       true,
		&net.OpError{Op: "dial", Err: errRefused}:           false,
		context.Canceled: false,
		nil:              false,
	} {
		if got := fetch.TimedOut(err); got != want {
			t.Errorf("%v: %v", err, got)
		}
	}
}

var errRefused = errors.New("connection refused")

// timeoutError is a network error that timed out.
type timeoutError struct{}

func (timeoutError) Error() string   { return "i/o timeout" }
func (timeoutError) Timeout() bool   { return true }
func (timeoutError) Temporary() bool { return true }
