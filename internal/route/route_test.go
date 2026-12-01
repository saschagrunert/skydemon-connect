package route_test

import (
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// A route's title says which of its file's routes it is, where the file
// holds several.
func TestTitle(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		number, count int
		want          string
	}{
		{1, 1, "Plan"},
		// From a route made by hand, e.g. in a test.
		{0, 0, "Plan"},
		{1, 3, "Plan (route 1 of 3)"},
		{3, 3, "Plan (route 3 of 3)"},
	} {
		r := route.Route{Name: "Plan", RouteNumber: tc.number, RouteCount: tc.count}
		if got := r.Title(); got != tc.want {
			t.Errorf("route %d of %d: %q, want %q", tc.number, tc.count, got, tc.want)
		}
	}
}
