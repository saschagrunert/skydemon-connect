package update

import (
	"errors"
	"testing"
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
		a, errA := ParseVersion(tc.a)
		b, errB := ParseVersion(tc.b)

		if errA != nil || errB != nil {
			t.Fatalf("%s %s: %v %v", tc.a, tc.b, errA, errB)
		}

		if got := a.Compare(b); got != tc.want {
			t.Errorf("%s vs %s: %d, want %d", tc.a, tc.b, got, tc.want)
		}

		if got := b.Compare(a); got != -tc.want {
			t.Errorf("%s vs %s: %d, want %d", tc.b, tc.a, got, -tc.want)
		}
	}
}

// Only a tag or a clean build of one is a version: a development build,
// one with changes, or one git describe couldn't name never updates.
func TestParseVersion(t *testing.T) {
	t.Parallel()

	for _, s := range []string{
		"dev", "", "1.2.3", "v1.2", "v1.2.3-dirty", "v1.2.3-12-g95cce61-dirty", "95cce61",
		"v1.2.3+meta", "v1.2.3-rc..1", "v1.2.3-", "v1.2.3-12-gXYZ", " v1.2.3",
		"v99999999999999999999.0.0", "v1.2.3-99999999999999999999-g95cce61", "v1.2.3-rc_1",
	} {
		_, err := ParseVersion(s)
		if !errors.Is(err, ErrNoVersion) {
			t.Errorf("%q: %v, want %v", s, err, ErrNoVersion)
		}
	}

	for s, release := range map[string]bool{
		"v1.2.3":              true,
		"v0.0.1":              true,
		"v1.3.0-rc.1":         false,
		"v1.3.0-beta":         false,
		"v0.6.0-12-g95cce61":  false,
		"v0.7.0-0-gabc1234":   false,
		"v1.3.0-rc.1-5-gabcd": false,
	} {
		v, err := ParseVersion(s)
		if err != nil || v.Release() != release || v.String() != s {
			t.Errorf("%q: %v, release %v, %q", s, err, v.Release(), v.String())
		}
	}
}

// The channels go by their names, in any case, and nothing else.
func TestParseChannel(t *testing.T) {
	t.Parallel()

	for s, want := range map[string]Channel{
		"releases": Releases, "Unstable": Unstable, "off\r\n": Off, "OFF": Off,
	} {
		got, err := ParseChannel(s)
		if err != nil || got != want {
			t.Errorf("%q: %v %v", s, got, err)
		}
	}

	for _, s := range []string{"", "release", "main", "on"} {
		_, err := ParseChannel(s)
		if !errors.Is(err, ErrChannel) {
			t.Errorf("%q: %v", s, err)
		}
	}

	for _, c := range Channels() {
		got, err := ParseChannel(c.String())
		if err != nil || got != c || c.Title() == c.String() {
			t.Errorf("%v: %v %v %q", c, got, err, c.Title())
		}
	}
}
