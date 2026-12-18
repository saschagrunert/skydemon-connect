package update

import (
	"errors"
	"testing"
)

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

	for s, want := range map[string]struct{ release, build bool }{
		"v1.2.3":              {release: true},
		"v0.0.1":              {release: true},
		"v1.3.0-rc.1":         {},
		"v1.3.0-beta":         {},
		"v0.6.0-12-g95cce61":  {build: true},
		"v0.7.0-0-gabc1234":   {build: true},
		"v1.3.0-rc.1-5-gabcd": {build: true},
	} {
		v, err := ParseVersion(s)
		if err != nil || v.Release() != want.release || v.Build() != want.build || v.String() != s {
			t.Errorf("%q: %v, release %v, build %v, %q", s, err, v.Release(), v.Build(), v.String())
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
		if !errors.Is(err, errChannel) {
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
