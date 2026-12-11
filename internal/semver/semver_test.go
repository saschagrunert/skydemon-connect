package semver_test

import (
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/semver"
)

// Versions order by their numbers, a pre-release before its release, and
// a build of main after the tag it follows, by its commits, never before
// the next release or its pre-releases; the build of a tag's own commit
// is that tag.
func TestCompare(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		a, b string
		want int
	}{
		{"v1.2.3", "v1.2.3", 0},
		{"v1.2.3", "v1.2.4", -1},
		{"v1.10.0", "v1.9.9", 1},
		{"v2.0.0", "v1.99.99", 1},
		{"v1.3.0-rc.1", "v1.3.0", -1},
		{"v1.3.0-rc.1", "v1.3.0-rc.2", -1},
		{"v1.3.0-rc.10", "v1.3.0-rc.9", 1},
		{"v1.3.0-alpha", "v1.3.0-beta", -1},
		{"v1.3.0-1", "v1.3.0-alpha", -1},
		{"v1.3.0-rc", "v1.3.0-rc.1", -1},
		{"v1.3.0-rc.1", "v1.2.9", 1},
		// Builds of main after a tag.
		{"v0.6.0-12-g95cce61", "v0.6.0", 1},
		{"v0.6.0-12-g95cce61", "v0.6.0-13-gabcdef0", -1},
		{"v0.6.0-12-g95cce61", "v0.6.1", -1},
		{"v0.6.0-12-g95cce61", "v0.6.1-rc.1", -1},
		{"v0.6.0-120-g95cce61", "v0.6.0-12-g95cce61", 1},
		{"v0.6.0-0-g95cce61", "v0.6.0", 0},
		{"v0.7.0-0-gabc1234", "v0.6.0-99-g95cce61", 1},
		{"v1.3.0-rc.1-5-gabcdef0", "v1.3.0-rc.1", 1},
		{"v1.3.0-rc.1-5-gabcdef0", "v1.3.0-rc.2", -1},
		{"v1.3.0-rc.1-5-gabcdef0", "v1.3.0", -1},
		// The same count after a tag: no telling which is newer.
		{"v0.6.0-12-g95cce61", "v0.6.0-12-gabcdef0", 0},
	} {
		a, errA := semver.Parse(tc.a)
		b, errB := semver.Parse(tc.b)

		if errA != nil || errB != nil {
			t.Fatalf("%s %s: %v %v", tc.a, tc.b, errA, errB)
		}

		if got := a.Compare(&b); got != tc.want {
			t.Errorf("%s vs %s: %d, want %d", tc.a, tc.b, got, tc.want)
		}

		if got := b.Compare(&a); got != -tc.want {
			t.Errorf("%s vs %s: %d, want %d", tc.b, tc.a, got, -tc.want)
		}
	}
}
