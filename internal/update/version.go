package update

import (
	"cmp"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

// ErrNoVersion is a version the update can't order, e.g. "dev" or one of
// a build with changes not committed, "-dirty": such a build is never
// updated.
var ErrNoVersion = errors.New("not a version of a release or of a build of main")

// versionRE is a release's tag, v1.2.3, maybe with a pre-release of
// letters, digits and dots, v1.3.0-rc.1, as release.yml takes them, and
// maybe the commits since it and the commit, as git describe names a
// build after it, v1.2.3-12-g95cce61. A pre-release has no hyphen, so
// that the two are never mistaken for each other.
var versionRE = regexp.MustCompile(
	`^v(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*))?(?:-(\d+)-g([0-9a-f]{4,40}))?$`)

// Version is a version of SkyDemonConnect: a release's, or a build's
// after a release's tag, as git describe names it.
type Version struct {
	text    string
	numbers [3]int
	pre     []string
	// commits are those since the tag, 0 for the tag's own build; build:
	// the version is a build's, as git describe names it, also of the
	// tag's own commit, v1.2.3-0-g95cce61.
	commits int
	build   bool
}

// ParseVersion parses s, e.g. v1.2.3, v1.3.0-rc.1 or v1.2.3-12-g95cce61;
// anything else is ErrNoVersion.
func ParseVersion(s string) (Version, error) {
	match := versionRE.FindStringSubmatch(s)
	if match == nil {
		return Version{}, fmt.Errorf("%q: %w", s, ErrNoVersion)
	}

	v := Version{text: s}

	for i := range v.numbers {
		n, err := strconv.Atoi(match[i+1])
		if err != nil {
			return Version{}, fmt.Errorf("%q: %w", s, ErrNoVersion)
		}

		v.numbers[i] = n
	}

	if match[4] != "" {
		v.pre = strings.Split(match[4], ".")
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

		v.commits, v.build = n, true
	}

	return v, nil
}

// String is the version as parsed.
func (v Version) String() string { return v.text }

// Release reports whether v is a release's tag, not a pre-release's nor
// a build's: what the Releases channel installs.
func (v Version) Release() bool { return len(v.pre) == 0 && !v.build }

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
// the tag's own commit, v1.2.3-0-g95cce61, is the same as v1.2.3: neither
// updates to the other.
func (v Version) Compare(w Version) int {
	for i := range v.numbers {
		if c := cmp.Compare(v.numbers[i], w.numbers[i]); c != 0 {
			return c
		}
	}

	switch {
	case len(v.pre) == 0 && len(w.pre) > 0:
		return 1
	case len(v.pre) > 0 && len(w.pre) == 0:
		return -1
	}

	if c := comparePre(v.pre, w.pre); c != 0 {
		return c
	}

	return cmp.Compare(v.commits, w.commits)
}

// comparePre compares two pre-releases' parts as semantic versioning
// does: numbers by their value and before words, words as text, and a
// pre-release with more parts after one it starts with.
func comparePre(a, b []string) int {
	for i := range min(len(a), len(b)) {
		numA, errA := strconv.Atoi(a[i])
		numB, errB := strconv.Atoi(b[i])

		var c int

		switch {
		case errA == nil && errB == nil:
			c = cmp.Compare(numA, numB)
		case errA == nil:
			c = -1
		case errB == nil:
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
