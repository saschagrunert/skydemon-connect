package plugin

import (
	"encoding/json"
	"maps"
	"regexp"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/semver"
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

	b, err := readIn(dir, stampName, maxSmallFile)
	if err == nil && json.Unmarshal(b, &s) != nil {
		s = stamp{}
	}

	return s
}

// newerThan compares the package installed, of the stamp have and the
// manifest's manVersion, with that of own: above 0 if the installed one is
// to stay as newer, below 0 if older, 0 if the same version. That of
// own.failed is older, see Upkeep.Failed.
//
// The versions tell, see compareVersions, those of the stamps, else the
// manifest's numbers alone. A development build, 0.0.0, goes by the files
// alone: 0. Of the same version, this copy's files win where they differ,
// e.g. a damaged package's, or a development build's after a tag, which
// keeps its version when amended or rebuilt with changes: two copies of
// such builds sharing the packages folder replace each other's.
func newerThan(have stamp, manVersion string, own thisCopy) int {
	switch {
	case packageVersion(own.version) == devVersion:
		return 0
	case have.Version == "":
		return compareVersions(manVersion, packageVersion(own.version))
	case have.Version == own.failed:
		return -1
	}

	return compareVersions(have.Version, own.version)
}

// describeRE splits a build after a tag, as git describe names it without
// a -dirty at its end, e.g. v1.3.0-5-gabcdef or v1.3.0-rc.1-5-gabcdef,
// into the tag and the commits since.
var describeRE = regexp.MustCompile(`^(.+)-(\d+)-g[0-9a-f]+$`)

// tagRE splits a tag into its numbers and its pre-release, whose parts may
// hold hyphens, as of v1.3.0-rc.1 or v1.3.0-beta-2.
var tagRE = regexp.MustCompile(`^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$`)

// parseVersion is the parts of a version, see describeRE and tagRE, its
// build metadata after a "+" left out, as semantic versioning orders
// without it; of one that isn't, the numbers it starts with, else 0.0.0:
// more lenient than semver.Parse, as of any copy's package.
func parseVersion(s string) semver.Version {
	var v semver.Version

	s, _, _ = strings.Cut(s, "+")

	tag := strings.TrimSuffix(s, "-dirty")
	if m := describeRE.FindStringSubmatch(tag); m != nil {
		tag = m[1]
		v.Commits, _ = strconv.Atoi(m[2]) // too many for an int: 0
		v.Build = true
	}

	match := tagRE.FindStringSubmatch(tag)
	if match == nil {
		match = versionRE.FindStringSubmatch(s)
		if match == nil {
			return semver.Version{}
		}

		match = append(match, "")
		v.Commits, v.Build = 0, false
	}

	for i := range v.Numbers {
		n, err := strconv.Atoi(match[i+1])
		if err != nil {
			return semver.Version{}
		}

		v.Numbers[i] = n
	}

	if match[4] != "" {
		v.Pre = strings.Split(match[4], ".")
	}

	return v
}

// compareVersions compares two versions of SkyDemonConnect, or of the
// package, see packageVersion: -1 if a is older, 0 if the same, 1 if newer,
// as semver.Version.Compare orders them, of parseVersion's parts. One that
// isn't a version counts as 0.0.0.
func compareVersions(a, b string) int {
	left, right := parseVersion(a), parseVersion(b)

	return left.Compare(&right)
}
