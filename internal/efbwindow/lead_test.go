package efbwindow_test

import (
	"net/http"
	"strings"
	"testing"
	"testing/synctest"
	"time"
)

// An address of this PC leads the browser to a long one, for a while and until
// the next: only as the browser opens it for another program, and by its whole
// name.
func TestLeadTo(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		const planner = "https://planner.example/#open=UEsDBA"

		w := newWindow(t)

		lead, isOwn := strings.CutPrefix(w.LeadTo(planner), "http://localhost:49081")
		if !isOwn || len(lead) < len("/to/")+20 {
			t.Fatalf("leads by %s", lead)
		}

		ask := func(path, site string) (int, string) {
			rec := request(t, w, path, func(r *http.Request) {
				r.Header.Del("Skydemonconnect-Window")
				r.Header.Set("Sec-Fetch-Site", site)
			})

			return rec.Code, rec.Header().Get("Location")
		}

		for _, tc := range []struct {
			path, site string
			want       int
		}{
			{lead, "none", http.StatusFound},
			{lead, "", http.StatusFound},
			{lead, "cross-site", http.StatusForbidden},
			{lead + "x", "none", http.StatusNotFound},
			{"/to/", "none", http.StatusNotFound},
			{"/to", "none", http.StatusForbidden},
		} {
			code, where := ask(tc.path, tc.site)
			if code != tc.want || (where == planner) != (tc.want == http.StatusFound) {
				t.Errorf("%s from %q: %d to %q, want %d", tc.path, tc.site, code, where, tc.want)
			}
		}

		next := strings.TrimPrefix(w.LeadTo(planner+"2"), "http://localhost:49081")
		if code, _ := ask(lead, "none"); code != http.StatusNotFound || next == lead {
			t.Errorf("the one before: %d", code)
		}

		if code, where := ask(next, "none"); code != http.StatusFound || where != planner+"2" {
			t.Errorf("the next: %d to %q", code, where)
		}

		time.Sleep(3 * time.Minute)

		if code, _ := ask(next, "none"); code != http.StatusNotFound {
			t.Errorf("later: %d", code)
		}
	})
}

// Before the first, none of these leads anywhere.
func TestLeadToNone(t *testing.T) {
	t.Parallel()

	rec := request(t, newWindow(t), "/to/", func(r *http.Request) {
		r.Header.Set("Sec-Fetch-Site", "none")
	})
	if rec.Code != http.StatusNotFound || rec.Header().Get("Location") != "" {
		t.Errorf("%d to %q", rec.Code, rec.Header().Get("Location"))
	}
}
