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
// v1.3.0-rc.1, and the ID of the package's files, see files.
type stamp struct {
	Version string `json:"version"`
	ID      string `json:"id"`
}

// stamped is content with its stamp, of id and version, to install.
func stamped(content map[string][]byte, id, version string) map[string][]byte {
	out := maps.Clone(content)

	b, err := json.Marshal(stamp{Version: version, ID: id})
	if err == nil { // two strings always are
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
		s = stamp{Version: "", ID: ""}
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

// describeRE splits a version as git describe makes it: v1.3.0,
// v1.3.0-rc.1, v1.3.0-5-gabcdef or v1.3.0-rc.1-5-gabcdef, without a
// -dirty at its end.
var describeRE = regexp.MustCompile(
	`^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.]+?))?(?:-(\d+)-g[0-9a-f]+)?$`)

// version is a version's parts: its numbers, its pre-release's, e.g. rc
// and 1 of -rc.1, and the commits since its tag, of git describe.
type version struct {
	numbers [3]int
	pre     []string
	commits int
}

// parseVersion is the parts of a version, see describeRE; of one that
// isn't, the numbers it starts with, else 0.0.0.
func parseVersion(s string) version {
	var v version

	match := describeRE.FindStringSubmatch(strings.TrimSuffix(s, "-dirty"))
	if match == nil {
		match = versionRE.FindStringSubmatch(s)
		if match == nil {
			return v
		}

		match = append(match, "", "")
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

	v.commits, _ = strconv.Atoi(match[5]) // "" is none: 0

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
