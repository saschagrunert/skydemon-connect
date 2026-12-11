package plugin

import "testing"

// The seeds of the fuzz tests run with go test as any test; go test
// -fuzz runs them further, which CI doesn't.

// Versions of whatever form compare as an order: each the same as itself,
// and a before b as b after a.
func FuzzCompareVersions(f *testing.F) {
	for _, pair := range [][2]string{
		{"v1.2.3", "v1.3.0-rc.1"},
		{"v1.3.0-rc.1", "v1.3.0-rc.1-5-gabcdef"},
		{"v1.3.0-beta-2", "v1.3.0-beta.10"},
		{"v1.2.3+build", "v1.2.3-dirty"},
		{"dev", "1.2"},
		{"v99999999999999999999.0.0", ""},
	} {
		f.Add(pair[0], pair[1])
	}

	f.Fuzz(func(t *testing.T, a, b string) {
		if got := compareVersions(a, a); got != 0 {
			t.Errorf("%q against itself: %d", a, got)
		}

		if fwd, back := compareVersions(a, b), compareVersions(b, a); fwd != -back {
			t.Errorf("%q against %q: %d, the other way %d", a, b, fwd, back)
		}
	})
}
