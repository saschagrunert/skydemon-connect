// Package semver orders SkyDemonConnect's versions: a release's tag,
// v1.2.3, maybe of a pre-release, v1.3.0-rc.1, as semantic versioning
// orders them, and a build after a tag, as git describe names it,
// v1.2.3-12-g95cce61, after the tag by the commits since. The update
// parses them strictly, see Parse; the plugin's install, of versions of
// any copy, builds a Version of its own, more leniently.
package semver

import (
	"cmp"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

// ErrNoVersion is a version Parse can't order, e.g. "dev" or one of a
// build with changes not committed, "-dirty".
var ErrNoVersion = errors.New("not a version of a release or of a build of main")

// versionRE is a release's tag, v1.2.3, maybe with a pre-release of
// letters, digits and dots, v1.3.0-rc.1, as release.yml takes them, and
// maybe the commits since it and the commit, as git describe names a
// build after it, v1.2.3-12-g95cce61. A pre-release has no hyphen, so
// that the two are never mistaken for each other.
var versionRE = regexp.MustCompile(
	`^v(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*))?(?:-(\d+)-g([0-9a-f]{4,40}))?$`)

// Version is a version's parts.
type Version struct {
	// Numbers are its major, minor and patch numbers.
	Numbers [3]int
	// Pre are its pre-release's parts, e.g. rc and 1 of -rc.1.
	Pre []string
	// Commits are those since the tag, 0 for the tag's own build; Build
	// says the version is a build's, as git describe names it, also of
	// the tag's own commit, v1.2.3-0-g95cce61.
	Commits int
	Build   bool
}

// Parse parses s, e.g. v1.2.3, v1.3.0-rc.1 or v1.2.3-12-g95cce61;
// anything else is ErrNoVersion.
func Parse(s string) (Version, error) {
	match := versionRE.FindStringSubmatch(s)
	if match == nil {
		return Version{}, fmt.Errorf("%q: %w", s, ErrNoVersion)
	}

	var v Version

	for i := range v.Numbers {
		n, err := strconv.Atoi(match[i+1])
		if err != nil {
			return Version{}, fmt.Errorf("%q: %w", s, ErrNoVersion)
		}

		v.Numbers[i] = n
	}

	if match[4] != "" {
		v.Pre = strings.Split(match[4], ".")
	}

	// A build with changes, of git describe --dirty without --long.
	if match[5] == "" && match[4] == "dirty" {
		return Version{}, fmt.Errorf("%q: %w", s, ErrNoVersion)
	}

	if match[5] != "" {
		n, err := strconv.Atoi(match[5])
		if err != nil {
			return Version{}, fmt.Errorf("%q: %w", s, ErrNoVersion)
		}

		v.Commits, v.Build = n, true
	}

	return v, nil
}

// Release reports whether v is a release's tag, not a pre-release's nor
// a build's.
func (v *Version) Release() bool { return len(v.Pre) == 0 && !v.Build }

// Compare orders v and w: below 0 if v is older, above 0 if newer, 0 for
// the same, or for two builds that can't be told apart, e.g. of the same
// number of commits after one tag on different branches.
//
// By the numbers first, then a pre-release, v1.3.0-rc.1, is older than
// its release, as in semantic versioning, by its parts; then a build
// after a tag, v1.2.3-12-g95cce61, is newer than the tag, by the commits
// since it: not semantic versioning's pre-release, which it looks like,
// but what git describe means. So the build of main after v1.2.3 is newer
// than v1.2.3, and older than v1.2.4 and its pre-releases. The build of
// the tag's own commit, v1.2.3-0-g95cce61, is the same as v1.2.3.
func (v *Version) Compare(w *Version) int {
	for i := range v.Numbers {
		if c := cmp.Compare(v.Numbers[i], w.Numbers[i]); c != 0 {
			return c
		}
	}

	switch {
	case len(v.Pre) == 0 && len(w.Pre) > 0:
		return 1
	case len(v.Pre) > 0 && len(w.Pre) == 0:
		return -1
	}

	if c := comparePre(v.Pre, w.Pre); c != 0 {
		return c
	}

	return cmp.Compare(v.Commits, w.Commits)
}

// comparePre compares two pre-releases' parts as semantic versioning
// does: numbers by their value and before words, words as text, and a
// pre-release with more parts after one it starts with.
func comparePre(a, b []string) int {
	for i := range min(len(a), len(b)) {
		numA, okA := preNumber(a[i])
		numB, okB := preNumber(b[i])

		var c int

		switch {
		case okA && okB:
			c = cmp.Compare(numA, numB)
		case okA:
			c = -1
		case okB:
			c = 1
		default:
			c = strings.Compare(a[i], b[i])
		}

		if c != 0 {
			return c
		}
	}

	return cmp.Compare(len(a), len(b))
}

// preNumber is the value of a pre-release's part of digits only, which
// semantic versioning compares as a number: "-1" or "+1" is no number.
// A number too large for an int counts as a word.
func preNumber(s string) (int, bool) {
	if s == "" || strings.Trim(s, "0123456789") != "" {
		return 0, false
	}

	n, err := strconv.Atoi(s)

	return n, err == nil
}
