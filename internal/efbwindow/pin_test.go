package efbwindow_test

import (
	"errors"
	"net/http"
	"slices"
	"testing"
	"testing/synctest"

	"github.com/saschagrunert/skydemon-connect/internal/efbwindow"
)

var errPin = errors.New("no window")

// pinned is a window whose page's pin works, unless failed is set, and what
// it was clicked to, in order.
func pinned(t *testing.T, failed *bool) (*efbwindow.Window, *[]bool) {
	t.Helper()

	clicks := new([]bool)

	return newWindowWith(t, func(cfg *efbwindow.Config) {
		cfg.Pinned = func() bool { return len(*clicks) > 0 && (*clicks)[len(*clicks)-1] }
		cfg.Pin = func(on bool) error {
			if *failed {
				return errPin
			}

			*clicks = append(*clicks, on)

			return nil
		}
	}), clicks
}

// A click on the page's pin has its window kept on top, or no longer, and
// the page is told with what it is to show whether that is so, also with
// that its window is to close.
func TestPin(t *testing.T) {
	t.Parallel()

	var failed bool

	w, clicks := pinned(t, &failed)

	shows := func(want bool) {
		t.Helper()

		for _, query := range []string{"", "&with=msfs"} {
			h := request(t, w, "/state?after="+query, nil).Header()
			if got := h.Get("Skydemonconnect-Pinned"); (got == "1") != want {
				t.Errorf("%q: told %q, want %v", query, got, want)
			}
		}
	}
	shows(false)

	for _, step := range []struct {
		body   string
		failed bool
		want   int
		shows  bool
	}{
		{`{"on":true}`, false, http.StatusNoContent, true},
		{`{"on":false}`, true, http.StatusConflict, true},
		{`{"on":false}`, false, http.StatusNoContent, false},
		{`{"on":true}`, true, http.StatusConflict, false},
		{`{"on":true}`, false, http.StatusNoContent, true},
	} {
		failed = step.failed

		if rec := post(t, w, "/pin", step.body, nil); rec.Code != step.want {
			t.Errorf("%s, failed %v: %d %s", step.body, failed, rec.Code, rec.Body)
		}

		shows(step.shows)
	}

	if !slices.Equal(*clicks, []bool{true, false, true}) {
		t.Errorf("clicked %v", *clicks)
	}

	w.MSFSClosed()
	shows(true)
}

// Only the page itself may click its pin, and say no more than on or off.
func TestPinRefused(t *testing.T) {
	t.Parallel()

	for _, tc := range append(refusedPosts(`{"on":true}`), []refusedPost{
		{"nothing", "", nil, http.StatusBadRequest},
		{"neither on nor off", `{}`, nil, http.StatusBadRequest},
		{"none", `{"on":null}`, nil, http.StatusBadRequest},
		{"no pin", "null", nil, http.StatusBadRequest},
		{"a text", `{"on":"true"}`, nil, http.StatusBadRequest},
		{"two", `{"on":true}{"on":false}`, nil, http.StatusBadRequest},
		{"a window of its own", `{"on":true,"title":"Editor"}`, nil, http.StatusBadRequest},
	}...) {
		w, clicks := pinned(t, new(bool))

		rec := post(t, w, "/pin", tc.body, tc.change)
		if rec.Code != tc.want || rec.Header().Get("Access-Control-Allow-Origin") != "" ||
			len(*clicks) > 0 {
			t.Errorf("%s: %d %s, headers %v, want %d; clicked %v",
				tc.name, rec.Code, rec.Body, rec.Header(), tc.want, *clicks)
		}
	}
}

// Clicks without pause count with what the page asks: 20 a second at most.
func TestPinTooOften(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		w, clicks := pinned(t, new(bool))

		for range 5 {
			ask(t, w)
		}

		for i := range 20 {
			want := http.StatusNoContent
			if i >= 15 {
				want = http.StatusTooManyRequests
			}

			if rec := post(t, w, "/pin", `{"on":true}`, nil); rec.Code != want {
				t.Errorf("click %d: %d, want %d", i+1, rec.Code, want)
			}
		}

		if len(*clicks) != 15 {
			t.Errorf("clicked %d times", len(*clicks))
		}
	})
}
