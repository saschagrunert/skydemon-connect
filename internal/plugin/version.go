package plugin

import (
	"cmp"
	"encoding/json"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

// stampName is the file in the package that says which SkyDemonConnect
// installed it: MSFS's manifest has room for three numbers only, which
// tell neither a pre-release nor a build after a tag from the release.
const stampName = "skydemon-connect.json"

// stamp is what stampName holds: SkyDemonConnect's version, e.g.
// v1.3.0-rc.1, and the token installed with the package, see Token, which
// an older SkyDemonConnect didn't install.
type stamp struct {
	Version string `json:"version"`
	Token   string `json:"token,omitempty"`
}

// stamped is content with its stamp, of version and token, to install.
func stamped(content map[string][]byte, version, token string) map[string][]byte {
	out := maps.Clone(content)

	b, err := json.Marshal(stamp{Version: version, Token: token})
	if err == nil { // a string always is
		out[stampName] = append(b, '\n')
	}

	return out
}

// readStamp is the stamp of the package in dir, empty without one, as an
// older SkyDemonConnect installed none.
func readStamp(dir string) stamp {
	var s stamp

	b, err := os.ReadFile(filepath.Join(dir, stampName))
	if err == nil && json.Unmarshal(b, &s) != nil {
		s = stamp{Version: "", Token: ""}
	}

	return s
}

// newerThan compares the package installed, of the stamp have and the
// manifest's manVersion, with this SkyDemonConnect's of version: above 0
// if the installed one is to stay as newer, below 0 if older, 0 if the
// same version.
//
// The versions tell, see compareVersions, those of the stamps, else the
// manifest's numbers alone. A development build, 0.0.0, goes by the files
// alone: 0. Of the same version, this copy's files win where they differ,
// e.g. a damaged package's, or a development build's after a tag, which
// keeps its version when amended or rebuilt with changes: two copies of
// such builds sharing the packages folder replace each other's.
func newerThan(have stamp, manVersion, version string) int {
	if packageVersion(version) == devVersion {
		return 0
	}

	if have.Version == "" {
		return compareVersions(manVersion, packageVersion(version))
	}

	return compareVersions(have.Version, version)
}

// describeRE splits a build after a tag, as git describe names it without
// a -dirty at its end, e.g. v1.3.0-5-gabcdef or v1.3.0-rc.1-5-gabcdef,
// into the tag and the commits since.
var describeRE = regexp.MustCompile(`^(.+)-(\d+)-g[0-9a-f]+$`)

// tagRE splits a tag into its numbers and its pre-release, whose parts may
// hold hyphens, as of v1.3.0-rc.1 or v1.3.0-beta-2.
var tagRE = regexp.MustCompile(`^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$`)

// version is a version's parts: its numbers, its pre-release's, e.g. rc
// and 1 of -rc.1, and the commits since its tag, of git describe.
type version struct {
	numbers [3]int
	pre     []string
	commits int
}

// parseVersion is the parts of a version, see describeRE and tagRE, its
// build metadata after a "+" left out, as semantic versioning orders
// without it; of one that isn't, the numbers it starts with, else 0.0.0.
func parseVersion(s string) version {
	var v version

	s, _, _ = strings.Cut(s, "+")

	tag := strings.TrimSuffix(s, "-dirty")
	if m := describeRE.FindStringSubmatch(tag); m != nil {
		tag = m[1]
		v.commits, _ = strconv.Atoi(m[2]) // too many for an int: 0
	}

	match := tagRE.FindStringSubmatch(tag)
	if match == nil {
		match = versionRE.FindStringSubmatch(s)
		if match == nil {
			return version{numbers: [3]int{}, pre: nil, commits: 0}
		}

		match = append(match, "")
		v.commits = 0
	}

	for i := range v.numbers {
		n, err := strconv.Atoi(match[i+1])
		if err != nil {
			return version{numbers: [3]int{}, pre: nil, commits: 0}
		}

		v.numbers[i] = n
	}

	if match[4] != "" {
		v.pre = strings.Split(match[4], ".")
	}

	return v
}

// compareVersions compares two versions of SkyDemonConnect, or of the
// package, see packageVersion: -1 if a is older, 0 if the same, 1 if newer.
// By their numbers, then a pre-release, e.g. 1.3.0-rc.1, is older than its
// release, by its parts as in semantic versioning, then a build after a
// tag, e.g. 1.3.0-5-gabcdef, is newer than the tag, by the commits since.
// One that isn't a version counts as 0.0.0.
func compareVersions(a, b string) int {
	left, right := parseVersion(a), parseVersion(b)

	for i := range left.numbers {
		if c := cmp.Compare(left.numbers[i], right.numbers[i]); c != 0 {
			return c
		}
	}

	switch {
	case len(left.pre) == 0 && len(right.pre) > 0:
		return 1
	case len(left.pre) > 0 && len(right.pre) == 0:
		return -1
	}

	if c := comparePre(left.pre, right.pre); c != 0 {
		return c
	}

	return cmp.Compare(left.commits, right.commits)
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
