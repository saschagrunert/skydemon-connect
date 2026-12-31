package update

import (
	"crypto/sha256"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/doclinks"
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

// permitted is what the permissions of text at indent grant, by scope, and
// whether there are any: a map, or {} for none.
func permitted(text, indent string) (map[string]string, bool) {
	_, block, found := strings.Cut("\n"+text, "\n"+indent+"permissions:")
	if !found {
		return nil, false
	}

	all := map[string]string{}

	for _, line := range strings.Split(block, "\n")[1:] {
		m := regexp.MustCompile(`^` + indent + `  ([a-z-]+): ([a-z]+)`).FindStringSubmatch(line)
		if m == nil {
			break
		}

		all[m[1]] = m[2]
	}

	return all, true
}

// jobs are the jobs of a workflow's text, each with its own.
func jobs(text string) map[string]string {
	_, text, _ = strings.Cut(text, "\njobs:\n")
	names := regexp.MustCompile(`(?m)^ {2}([a-z][a-z-]*):$`)
	out := map[string]string{}
	at := names.FindAllStringSubmatchIndex(text, -1)

	for i, name := range at {
		end := len(text)
		if i+1 < len(at) {
			end = at[i+1][0]
		}

		out[text[name[2]:name[3]]] = text[name[1]:end]
	}

	return out
}

// GitHub refuses a whole run at its start where a job of a workflow that it
// calls asks for more than the calling job grants, also a job the call skips.
func TestWorkflowCallPermissions(t *testing.T) {
	t.Parallel()

	call := regexp.MustCompile(`(?m)^ {4}uses: \./\.github/workflows/(.+)$`)
	ranks := []string{"", "none", "read", "write"}
	calls := 0

	files, err := filepath.Glob(filepath.Join("..", "..", ".github", "workflows", "*.yml"))
	if err != nil {
		t.Fatal(err)
	}

	for _, file := range files {
		name := filepath.Base(file)
		text := workflow(t, name)

		for job, body := range jobs(text) {
			called := call.FindStringSubmatch(body)
			if called == nil {
				continue
			}

			calls++

			granted, own := permitted(body, "    ")
			if !own {
				granted, _ = permitted(text, "")
			}

			callee := workflow(t, called[1])

			for asking, body := range jobs(callee) {
				asked, own := permitted(body, "    ")
				if !own {
					asked, _ = permitted(callee, "")
				}

				for scope, access := range asked {
					if slices.Index(ranks, access) > slices.Index(ranks, granted[scope]) {
						t.Errorf("%s: %s grants %s: %q, but %s of %s asks for %s",
							name, job, scope, granted[scope], asking, called[1], access)
					}
				}
			}
		}
	}

	if calls == 0 {
		t.Error("no workflow calls another")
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

// shippedPages are the pages the zip ships, by their paths with a slash,
// as the Makefile's BUNDLE_FILES lists them: its words, and the pages of
// its $(wildcard) that git tracks, but those of its $(filter-out), so
// that the tests run without make too. A change to its shape fails, to
// be read here anew.
func shippedPages(t *testing.T) []string {
	t.Helper()

	b, err := os.ReadFile(filepath.Join("..", "..", "Makefile"))
	if err != nil {
		t.Fatal(err)
	}

	m := regexp.MustCompile(`(?m)^BUNDLE_FILES = ((?:.*\\\n)*.*)$`).FindSubmatch(b)
	if m == nil {
		t.Fatal("no BUNDLE_FILES in the Makefile")
	}

	value := strings.ReplaceAll(string(m[1]), "\\\n", " ")
	glob := regexp.MustCompile(`\$\(wildcard ([^)]+)\)`).FindStringSubmatch(value)
	out := regexp.MustCompile(`\$\(filter-out ([^,]+),`).FindStringSubmatch(value)

	if glob == nil || out == nil {
		t.Fatalf("BUNDLE_FILES has no $(wildcard) or no $(filter-out): %s", value)
	}

	pages := trackedPages(t, glob[1])
	if len(pages) == 0 {
		pages, err = filepath.Glob(filepath.Join("..", "..", filepath.FromSlash(glob[1])))
		if err != nil {
			t.Fatal(err)
		}
	}

	var shipped []string

	for _, page := range pages {
		rel := path.Join(path.Dir(glob[1]), filepath.Base(page))
		if !slices.Contains(strings.Fields(out[1]), rel) {
			shipped = append(shipped, rel)
		}
	}

	// The words outside $(...), e.g. README.md.
	depth := 0
	word := ""

	for _, r := range value + " " {
		switch {
		case r == '(' && strings.HasSuffix(word, "$") || depth > 0 && r == '(':
			depth++
		case r == ')' && depth > 0:
			depth--
		case depth == 0 && (r == ' ' || r == '\t'):
			if word != "" && !strings.HasPrefix(word, "$") {
				shipped = append(shipped, word)
			}

			word = ""

			continue
		}

		word += string(r)
	}

	if len(pages) == 0 || !slices.Contains(shipped, "README.md") {
		t.Fatalf("BUNDLE_FILES ships no pages, or not README.md: %v", shipped)
	}

	return shipped
}

// trackedPages are the files of pattern, e.g. docs/*.md, that git
// tracks, as the Makefile's BUNDLE_DOCS takes them, none where git can't
// tell, e.g. outside a checkout: shippedPages then globs, as the
// Makefile does.
func trackedPages(t *testing.T, pattern string) []string {
	t.Helper()

	//nolint:gosec // the pattern is the Makefile's
	cmd := exec.CommandContext(t.Context(), "git", "ls-files", ":(glob)"+pattern)
	cmd.Dir = filepath.Join("..", "..")

	out, err := cmd.Output()
	if err != nil {
		t.Logf("git ls-files %s: %v; the pages there are taken", pattern, err)

		return nil
	}

	return strings.Fields(string(out))
}

// release.yml's notes, the text of their notes=, link every page the zip
// ships, see shippedPages, so that a new page isn't left out of them,
// and no other file, at an anchor the page has.
func TestReleaseNotesLinkDocs(t *testing.T) {
	t.Parallel()

	notes := regexp.MustCompile(`(?s)\bnotes="((?:[^"\\]|\\.)*)"`).
		FindStringSubmatch(workflow(t, "release.yml"))
	if notes == nil {
		t.Fatal("no notes= in release.yml")
	}

	linked := map[string]bool{}

	for _, link := range regexp.MustCompile(`\$\{docs\}/([^)#\s]+)(?:#([^)\s]+))?`).
		FindAllStringSubmatch(notes[1], -1) {
		page, anchor := link[1], link[2]
		linked[page] = true

		b, err := os.ReadFile(filepath.Join("..", "..", filepath.FromSlash(page)))
		if err != nil {
			t.Errorf("release.yml's notes link %s, which isn't there: %v", page, err)

			continue
		}

		if anchor != "" && !doclinks.Anchors(string(b))[anchor] {
			t.Errorf("release.yml's notes link %s#%s, an anchor it hasn't", page, anchor)
		}
	}

	shipped := map[string]bool{}

	for _, page := range shippedPages(t) {
		if !strings.HasSuffix(page, ".md") || page == "NOTICE.md" {
			continue
		}

		shipped[page] = true

		if !linked[page] {
			t.Errorf("release.yml's notes don't link %s, which the zip ships", page)
		}
	}

	for page := range linked {
		if !shipped[page] {
			t.Errorf("release.yml's notes link %s, which the zip doesn't ship", page)
		}
	}
}
