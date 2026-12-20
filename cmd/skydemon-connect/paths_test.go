package main

import "testing"

// SimBrief is told the app's name and version, without the v of a
// release's tag, as its documentation's example has it.
func TestSimBriefApp(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ version, want string }{
		{"v1.2.0", "SkyDemonConnect-1.2.0"},
		{"v0.10.0-3-gabc1234", "SkyDemonConnect-0.10.0-3-gabc1234"},
		{"dev", "SkyDemonConnect-dev"},
	} {
		if got := simbriefAppOf(tc.version); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.version, got, tc.want)
		}
	}
}
