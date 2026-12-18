package update

import "github.com/saschagrunert/skydemon-connect/internal/semver"

// ErrNoVersion is a version the update can't order, e.g. "dev" or one of
// a build with changes not committed, "-dirty": such a build is never
// updated.
var ErrNoVersion = semver.ErrNoVersion

// Version is a version of SkyDemonConnect: a release's, or a build's
// after a release's tag, as git describe names it, see semver.
type Version struct {
	text  string
	parts semver.Version
}

// ParseVersion parses s, e.g. v1.2.3, v1.3.0-rc.1 or v1.2.3-12-g95cce61;
// anything else is ErrNoVersion.
func ParseVersion(s string) (Version, error) {
	v, err := semver.Parse(s)
	if err != nil {
		return Version{}, err
	}

	return Version{text: s, parts: v}, nil
}

// String is the version as parsed.
func (v Version) String() string { return v.text }

// Release reports whether v is a release's tag, not a pre-release's nor
// a build's: what the Releases channel installs.
func (v Version) Release() bool { return v.parts.Release() }

// Build reports whether v is a build's, as git describe names it, e.g.
// v1.2.3-12-g95cce61: what the Unstable channel installs, and the only
// kind of version it does, so that a build of main never claims to be a
// release, which no build would then be newer than.
func (v Version) Build() bool { return v.parts.Build }

// Compare orders v and w, see semver.Version.Compare: neither of the
// same version, e.g. v1.2.3 and its own commit's build, v1.2.3-0-g95cce61,
// updates to the other.
func (v Version) Compare(w Version) int { return v.parts.Compare(&w.parts) }
