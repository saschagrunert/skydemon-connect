//go:build !js

package simbrief

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fetch"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

// testUser is a username, testID a pilot ID, neither SimBrief's.
const (
	testUser = "test.pilot_1"
	testID   = "424242"
)

// fetcher is a fake SimBrief fetcher that answers each request with
// answer, and keeps the requests' queries and User-Agents.
type fetcher struct {
	answer func(w http.ResponseWriter, r *http.Request)

	mu      sync.Mutex
	queries []url.Values
	agents  []string
}

func (f *fetcher) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	f.queries = append(f.queries, r.URL.Query())
	f.agents = append(f.agents, r.UserAgent())
	f.mu.Unlock()

	f.answer(w, r)
}

// serve starts a fake fetcher, and a client of it that follows redirects
// to it only, with an OFP of at most limit bytes.
func serve(t *testing.T, limit int64, answer func(http.ResponseWriter, *http.Request)) (
	*fetcher, *Client,
) {
	t.Helper()

	f := &fetcher{answer: answer}
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)

	host := strings.TrimPrefix(srv.URL, "http://")
	c := newClient(srv.URL+"/api/xml.fetcher.php", "SkyDemonConnect/test",
		"SkyDemonConnect-test", func(u *url.URL) bool { return u.Host == host }, limit)

	return f, c
}

// withBody answers with status and body, as JSON.
func withBody(status int, body []byte) func(http.ResponseWriter, *http.Request) {
	return func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_, _ = w.Write(body)
	}
}

// The latest OFP is asked for by the username, or by a pilot ID, as
// JSON, with the User-Agent, and the app named in client=, as SimBrief
// asks.
func TestLatest(t *testing.T) {
	t.Parallel()

	f, c := serve(t, MaxAnswer, withBody(http.StatusOK, readFixture(t, "ofp.json")))

	for _, tc := range []struct {
		line, key string
	}{{testUser, "username"}, {testID, "userid"}} {
		u, err := ParseUser(tc.line)
		if err != nil {
			t.Fatal(err)
		}

		p, err := c.Latest(t.Context(), u)
		if err != nil || p.Destination != "EDLN" {
			t.Errorf("%s: %+v, %v", tc.line, p, err)
		}
	}

	for i, want := range []url.Values{
		{"json": {"1"}, "username": {testUser}, "client": {"SkyDemonConnect-test"}},
		{"json": {"1"}, "userid": {testID}, "client": {"SkyDemonConnect-test"}},
	} {
		if got := f.queries[i]; got.Encode() != want.Encode() ||
			f.agents[i] != "SkyDemonConnect/test" {
			t.Errorf("request %d: %v by %q, want %v", i, got, f.agents[i], want)
		}
	}
}

// What SimBrief says goes, with any status; other answers are errors of
// their own, none naming the user.
func TestLatestFails(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name   string
		limit  int64
		answer func(http.ResponseWriter, *http.Request)
		err    error
		text   string
	}{
		{
			"unknown user, 200", MaxAnswer,
			withBody(http.StatusOK, readFixture(t, "unknown-user.json")), ErrUnknownUser, "",
		},
		{
			"unknown user, 400", MaxAnswer,
			withBody(http.StatusBadRequest, readFixture(t, "unknown-user.json")), ErrUnknownUser, "",
		},
		{"no plan", MaxAnswer, withBody(http.StatusOK, readFixture(t, "no-plan.json")), ErrNoPlan, ""},
		{
			"down", MaxAnswer, withBody(http.StatusServiceUnavailable, []byte("<html>down</html>")),
			errStatus, "SimBrief answered with status 503",
		},
		{"not an OFP", MaxAnswer, withBody(http.StatusOK, []byte(`[]`)), errAnswer, ""},
		{"too big", 100, withBody(http.StatusOK, readFixture(t, "ofp.json")), fileio.ErrTooBig, ""},
	} {
		_, c := serve(t, tc.limit, tc.answer)

		u, _ := ParseUser(testUser)

		_, err := c.Latest(t.Context(), u)
		if !errors.Is(err, tc.err) || tc.text != "" && err.Error() != tc.text ||
			strings.Contains(fmt.Sprint(err), testUser) {
			t.Errorf("%s: %v, want %v", tc.name, err, tc.err)
		}
	}
}

// An answer that refuses the request, or asks to wait, says for how long
// nothing may ask by itself; its error stays SimBrief's.
func TestLatestHolds(t *testing.T) {
	t.Parallel()

	noUser := string(readFixture(t, "unknown-user.json"))

	for _, tc := range []struct {
		status      int
		after, body string
		err         error
		want        time.Duration
	}{
		{http.StatusUnauthorized, "", "", errStatus, RefusedFor},
		{http.StatusForbidden, "", "<html>blocked</html>", errStatus, RefusedFor},
		{http.StatusTooManyRequests, "", "", errStatus, RefusedFor},
		{http.StatusTooManyRequests, "60", "", errStatus, RefusedFor},
		{http.StatusTooManyRequests, "7200", noUser, ErrUnknownUser, 2 * time.Hour},
		{http.StatusServiceUnavailable, "600", "", errStatus, 10 * time.Minute},
		{http.StatusServiceUnavailable, "", "", errStatus, 0},
		{http.StatusBadRequest, "", noUser, ErrUnknownUser, 0},
	} {
		_, c := serve(t, MaxAnswer, func(w http.ResponseWriter, r *http.Request) {
			if tc.after != "" {
				w.Header().Set("Retry-After", tc.after)
			}

			withBody(tc.status, []byte(tc.body))(w, r)
		})

		u, _ := ParseUser(testUser)
		_, err := c.Latest(t.Context(), u)

		var got time.Duration
		if hold, ok := errors.AsType[*HoldError](err); ok {
			got = hold.For
		}

		if !errors.Is(err, tc.err) || got != tc.want {
			t.Errorf("%d, Retry-After %q: %v for %s, want %s",
				tc.status, tc.after, err, got, tc.want)
		}
	}
}

// Redirects are followed within SimBrief only: elsewhere, nothing is
// asked, and the error doesn't name the user.
func TestLatestRedirects(t *testing.T) {
	t.Parallel()

	ofp := readFixture(t, "ofp.json")

	var other []string

	elsewhere := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		other = append(other, r.URL.String())
	}))
	t.Cleanup(elsewhere.Close)

	_, c := serve(t, MaxAnswer, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/xml.fetcher.php":
			http.Redirect(w, r, "/moved", http.StatusFound)
		case "/moved":
			withBody(http.StatusOK, ofp)(w, r)
		}
	})

	u, _ := ParseUser(testUser)

	p, err := c.Latest(t.Context(), u)
	if err != nil || p.Origin != "EDDK" {
		t.Errorf("within SimBrief: %+v, %v", p, err)
	}

	_, c = serve(t, MaxAnswer, func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, elsewhere.URL+"/", http.StatusFound)
	})

	_, err = c.Latest(t.Context(), u)
	if !errors.Is(err, fetch.ErrOffSite) || strings.Contains(err.Error(), testUser) ||
		len(other) != 0 {
		t.Errorf("elsewhere: %v, requests there %q", err, other)
	}

	// A loop within SimBrief ends.
	_, c = serve(t, MaxAnswer, func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/loop", http.StatusFound)
	})

	_, err = c.Latest(t.Context(), u)
	if !errors.Is(err, fetch.ErrTooManyRedirects) {
		t.Errorf("loop: %v", err)
	}
}

// A network error doesn't name the user either, which its URL would.
func TestLatestOffline(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.NotFoundHandler())
	base := srv.URL
	srv.Close()

	c := newClient(base, "SkyDemonConnect/test", "SkyDemonConnect-test",
		fetch.Within(allowedDomain), MaxAnswer)
	u, _ := ParseUser(testUser)

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()

	_, err := c.Latest(ctx, u)
	if !errors.Is(err, ErrUnreachable) || strings.Contains(err.Error(), testUser) {
		t.Errorf("offline: %v", err)
	}

	// A name that doesn't resolve, and the client's timeout, are no
	// connection either; another error isn't.
	for name, err := range map[string]error{
		"name":     &net.DNSError{Err: "no such host", Name: "www.simbrief.com", IsNotFound: true},
		"timeout":  context.DeadlineExceeded,
		"wrapped":  fmt.Errorf("read: %w", &net.OpError{Op: "read", Err: errBody}),
		"no match": errBody,
	} {
		if got := errors.Is(reached(err), ErrUnreachable); got != (name != "no match") {
			t.Errorf("%s: %v", name, reached(err))
		}
	}
}

var errBody = errors.New("body")

// The default client asks SimBrief's fetcher, naming the app.
func TestNew(t *testing.T) {
	t.Parallel()

	c := New("SkyDemonConnect/test", "SkyDemonConnect-test")

	u, err := url.Parse(c.base)
	if err != nil || !fetch.Within(allowedDomain)(u) || c.http.Timeout != timeout ||
		c.maxBody != MaxAnswer || c.app != "SkyDemonConnect-test" {
		t.Errorf("client %+v", c)
	}
}

// LatestAirframe asks as Latest does, and fails alike, never naming the
// user; also a plan whose route can't be read has its airframe.
func TestLatestAirframe(t *testing.T) {
	t.Parallel()

	f, c := serve(t, MaxAnswer, withBody(http.StatusOK, readFixture(t, "airframe.json")))
	u, _ := ParseUser(testUser)

	a, err := c.LatestAirframe(t.Context(), u)
	if err != nil || a.ICAO != "C172" || len(f.queries) != 1 ||
		f.queries[0].Get("username") != testUser || f.queries[0].Get("json") != "1" {
		t.Errorf("%+v, %v, %v", a, err, f.queries)
	}

	// No route in it: the plan isn't one, but the airframe is there.
	_, err = DecodePlan(readFixture(t, "airframe.json"))
	if err == nil {
		t.Error("the fixture has a route")
	}

	for _, tc := range []struct {
		name   string
		answer func(http.ResponseWriter, *http.Request)
		err    error
	}{
		{"unknown user", withBody(http.StatusBadRequest, readFixture(t, "unknown-user.json")), ErrUnknownUser},
		{"down", withBody(http.StatusServiceUnavailable, []byte("down")), errStatus},
		{"not an OFP", withBody(http.StatusOK, []byte(`{}`)), errAnswer},
	} {
		_, c := serve(t, MaxAnswer, tc.answer)

		_, err := c.LatestAirframe(t.Context(), u)
		if !errors.Is(err, tc.err) || strings.Contains(fmt.Sprint(err), testUser) {
			t.Errorf("%s: %v, want %v", tc.name, err, tc.err)
		}
	}
}

func TestParseUser(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		line string
		id   bool
		bad  bool
	}{
		{"pilot", false, false},
		{"  Test.Pilot-1_x \r", false, false},
		{"424242", true, false},
		{"42a", false, false},
		{"", false, true},
		{"two words", false, true},
		{"a&b=c", false, true},
		{"pä", false, true},
		{strings.Repeat("a", maxUser+1), false, true},
	} {
		u, err := ParseUser(tc.line)

		switch {
		case tc.bad && !errors.Is(err, ErrBadUser):
			t.Errorf("%q: %v", tc.line, err)
		case !tc.bad && (err != nil || u.id != tc.id || u.value != strings.TrimSpace(tc.line)):
			t.Errorf("%q: %+v, %v", tc.line, u, err)
		}
	}

	// It never prints itself.
	u, _ := ParseUser(testUser)
	for _, verb := range []string{"%v", "%+v", "%#v", "%s", "%q"} {
		if got := fmt.Sprintf(verb, u); got != "your SimBrief user" {
			t.Errorf("%s: %s", verb, got)
		}
	}
}
