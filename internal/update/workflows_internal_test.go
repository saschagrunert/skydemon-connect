package update

import (
	"crypto/sha256"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

// workflow is the workflow name's text, of .github/workflows.
func workflow(t *testing.T, name string) string {
	t.Helper()

	b, err := os.ReadFile(filepath.Join("..", "..", ".github", "workflows", name))
	if err != nil {
		t.Fatal(err)
	}

	return string(b)
}

// bashREs are the patterns text's run steps match with bash's =~, each
// set as re='<pattern>', in order, as POSIX extended ones, as bash takes
// them.
func bashREs(t *testing.T, text string) []*regexp.Regexp {
	t.Helper()

	found := regexp.MustCompile(`(?m)^ +re='([^']*)'$`).FindAllStringSubmatch(text, -1)
	out := make([]*regexp.Regexp, 0, len(found))

	for _, m := range found {
		re, err := regexp.CompilePOSIX(m[1])
		if err != nil {
			t.Fatal(err)
		}

		out = append(out, re)
	}

	return out
}

// rematch is the number of the BASH_REMATCH that text sets name to, as
// name=${BASH_REMATCH[n]}.
func rematch(t *testing.T, text, name string) int {
	t.Helper()

	set := regexp.MustCompile(`(?m)^ +` + name + `=\$\{BASH_REMATCH\[(\d+)\]\}$`).
		FindStringSubmatch(text)
	if set == nil {
		t.Fatalf("no %s=${BASH_REMATCH[n]}", name)
	}

	n, err := strconv.Atoi(set[1])
	if err != nil {
		t.Fatal(err)
	}

	return n
}

// The workflows check a version before signsums takes it, by
// ParseVersion: release.yml a tag's, or a dry run's build's, unstable.yml
// the build's that names ci's zip. Each takes the versions of its form
// that ParseVersion takes, and no others, so that none fails only at the
// signing, some 20 minutes in; unstable.yml's BASH_REMATCH are the
// version and the commit.
func TestWorkflowVersions(t *testing.T) {
	t.Parallel()

	release := bashREs(t, workflow(t, "release.yml"))
	text := workflow(t, "unstable.yml")
	unstable := bashREs(t, text)

	if len(release) != 2 || len(unstable) != 1 {
		t.Fatalf("%d patterns in release.yml, %d in unstable.yml, want 2 and 1",
			len(release), len(unstable))
	}

	// ParseVersion takes shorter commits; git describe never names one.
	const commit = "95cce61"

	sum := strings.Repeat("0a", sha256.Size)
	version, abbrev := rematch(t, text, "version"), rematch(t, text, "abbrev")

	for _, v := range []string{
		"v1.2.3",
		"v10.20.30",
		"v1.3.0-rc.1",
		"v1.3.0-rc1.2.x",
		"v1.3.0-beta",
		"v1.3.0-rc..1",
		"v1.3.0-.rc",
		"v1.3.0-rc.",
		"v1.3.0-rc_1",
		"v1.3.0-rc-1",
		"v1.3.0-",
		"v1.2",
		"1.2.3",
	} {
		parsed, err := ParseVersion(v)
		tag := err == nil && !parsed.parts.Build

		build := v + "-12-g" + commit
		_, err = ParseVersion(build)
		built := err == nil

		line := sum + "  SkyDemonConnect-" + build + ".zip"

		for _, tc := range []struct {
			name, in string
			re       *regexp.Regexp
			want     bool
		}{
			{"release.yml's tag", v, release[0], tag},
			{"release.yml's dry run", build, release[1], built},
			{"unstable.yml", line, unstable[0], built},
		} {
			if got := tc.re.MatchString(tc.in); got != tc.want {
				t.Errorf("%s takes %q: %v, ParseVersion: %v", tc.name, tc.in, got, tc.want)
			}
		}

		m := unstable[0].FindStringSubmatch(line)
		if built && (len(m) <= max(version, abbrev) || m[version] != build || m[abbrev] != commit) {
			t.Errorf("unstable.yml's BASH_REMATCH of %q: %q", line, m)
		}
	}
}

// make zizmor runs the image tools/zizmor/Containerfile pins, of the
// version ci.yml's zizmor-action installs, and fails while the two
// differ; CI runs the action, and make -n zizmor, which checks that the
// Makefile still reads the version, so this tells a bump of one alone
// in the tests too, also where they run without make.
func TestZizmorPin(t *testing.T) {
	t.Parallel()

	version := regexp.MustCompile(`(?s)zizmor-action@.*?\n +version: ([0-9.]+)\n`).
		FindStringSubmatch(workflow(t, "ci.yml"))
	if version == nil {
		t.Fatal("no zizmor-action version in ci.yml")
	}

	b, err := os.ReadFile(filepath.Join("..", "..", "tools", "zizmor", "Containerfile"))
	if err != nil {
		t.Fatal(err)
	}

	want := regexp.MustCompile(`(?m)^FROM ghcr\.io/zizmorcore/zizmor:` +
		regexp.QuoteMeta(version[1]) + `@sha256:[0-9a-f]{64}$`)
	if !want.Match(b) {
		t.Errorf("tools/zizmor/Containerfile isn't zizmor %s by digest, as ci.yml: %s",
			version[1], b)
	}
}

// release.yml's notes link every page the zip ships, which the Makefile's
// BUNDLE_FILES takes as every page in docs but development.md, so that a
// new page isn't left out of them.
func TestReleaseNotesLinkDocs(t *testing.T) {
	t.Parallel()

	pages, err := filepath.Glob(filepath.Join("..", "..", "docs", "*.md"))
	if err != nil {
		t.Fatal(err)
	}

	if len(pages) == 0 {
		t.Fatal("no pages in docs")
	}

	notes := workflow(t, "release.yml")

	for _, page := range pages {
		name := filepath.Base(page)
		if name == "development.md" {
			continue
		}

		if !strings.Contains(notes, "${docs}/docs/"+name) {
			t.Errorf("release.yml's notes don't link docs/%s, which the zip ships", name)
		}
	}
}
