package doclinks_test

import (
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/doclinks"
)

// root is the checkout's, from this package's folder.
const root = "../.."

// pages are the Markdown pages whose links are checked, by their paths
// in the checkout, with a slash: the top folder's and every one in docs.
func pages(t *testing.T) []string {
	t.Helper()

	docs, err := filepath.Glob(filepath.Join(root, "docs", "*.md"))
	if err != nil {
		t.Fatal(err)
	}

	if len(docs) == 0 {
		t.Fatal("no pages in docs")
	}

	list := make([]string, 0, 4+len(docs))
	list = append(list, "README.md", "CONTRIBUTING.md", "SECURITY.md", "NOTICE.md")

	for _, d := range docs {
		list = append(list, "docs/"+filepath.Base(d))
	}

	return list
}

// read is the text of the file at p, a path in the checkout with a slash.
func read(t *testing.T, p string) string {
	t.Helper()

	b, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(p)))
	if err != nil {
		t.Fatal(err)
	}

	return string(b)
}

// anchorsOf are the anchors of each page, by its path, read once.
func anchorsOf(t *testing.T) map[string]map[string]bool {
	t.Helper()

	anchors := map[string]map[string]bool{}
	for _, p := range pages(t) {
		anchors[p] = doclinks.Anchors(read(t, p))
	}

	return anchors
}

// check reports where, unless page, a path in the checkout with a slash,
// is a file, and anchor, if any, one of a page checked.
func check(t *testing.T, where, page, anchor string, anchors map[string]map[string]bool) {
	t.Helper()

	_, err := os.Stat(filepath.Join(root, filepath.FromSlash(page)))
	if err != nil {
		t.Errorf("%s: no file %s", where, page)

		return
	}

	if anchor == "" {
		return
	}

	pageAnchors, ok := anchors[page]
	if !ok {
		t.Errorf("%s: an anchor into %s, whose anchors aren't read", where, page)

		return
	}

	if !pageAnchors[anchor] {
		t.Errorf("%s: no anchor #%s in %s", where, anchor, page)
	}
}

// Each relative link of the pages is to a file of the checkout, and to an
// anchor it has.
func TestPagesLinks(t *testing.T) {
	t.Parallel()

	anchors := anchorsOf(t)
	checked := 0

	for _, p := range pages(t) {
		for _, l := range doclinks.Links(read(t, p)) {
			if !l.Relative() {
				continue
			}

			file, anchor, _ := strings.Cut(l.Target, "#")

			target := p
			if file != "" {
				target = path.Join(path.Dir(p), file)
			}

			check(t, p+":"+strconv.Itoa(l.Line)+" "+l.Target, target, anchor, anchors)

			checked++
		}
	}

	if checked == 0 {
		t.Error("no relative links read")
	}
}

// The anchors the workflows and the code point at are of the pages: the
// release notes', the settings file's and the options' help.
func TestCodeAnchors(t *testing.T) {
	t.Parallel()

	anchors := anchorsOf(t)

	for _, tc := range []struct {
		file string
		re   *regexp.Regexp
	}{
		{".github/workflows/release.yml", regexp.MustCompile(`\$\{docs\}/([^)#\s"]+)(?:#([^)\s"]+))?`)},
		{"internal/settingsfile/settingsfile.go", regexp.MustCompile(`/blob/main/([^#\s"\\]+)(?:#([\w-]+))?`)},
		{"cmd/skydemon-connect/flags.go", regexp.MustCompile(`docsURL\("([^"]+)", "([^"]+)"\)`)},
		// A string concatenated: its page, then its anchor.
		{"internal/exexml/exexml.go", regexp.MustCompile(`/blob/main/([^#\s"]+)" \+\s+` + "`#([\\w-]+)")},
	} {
		found := tc.re.FindAllStringSubmatch(read(t, tc.file), -1)
		if len(found) == 0 {
			t.Errorf("%s points at no page: %s", tc.file, tc.re)
		}

		for _, m := range found {
			check(t, tc.file+": "+m[0], m[1], m[2], anchors)
		}
	}
}

func TestSlug(t *testing.T) {
	t.Parallel()

	for heading, want := range map[string]string{
		"Update and uninstall":                   "update-and-uninstall",
		"The `-no-route` option":                 "the--no-route-option",
		"SimBrief, [VATSIM](https://x.org) & co": "simbrief-vatsim--co",
		"<a id=\"x\"></a>Größe: 5 kg":            "größe-5-kg",
		"Cafe\u0301 au lait":                     "cafe\u0301-au-lait",
		"The `_foo` option":                      "the-_foo-option",
		"_Emphasis_ and snake_case":              "emphasis-and-snake_case",
		"**Bold** and *more*":                    "bold-and-more",
		"Fuel &amp; payload":                     "fuel--payload",
	} {
		if got := doclinks.Slug(heading); got != want {
			t.Errorf("Slug(%q) = %q, want %q", heading, got, want)
		}
	}
}

func TestAnchorsAndLinks(t *testing.T) {
	t.Parallel()

	page := "# Top\n<a name=\"named\"></a>\n## Top\n```\n# Not a heading [x](y.md)\n```\n" +
		"See [a](b.md#c) and [d](https://e.org).\n[ref]: f.md\n" +
		"~~~\n# Not one either [x](z.md)\n```\n~~~\n# After\n"

	got := doclinks.Anchors(page)
	for _, want := range []string{"top", "top-1", "named", "after"} {
		if !got[want] {
			t.Errorf("no anchor %q in %v", want, got)
		}
	}

	if got["not-a-heading"] || got["not-one-either"] {
		t.Error("a heading read in a code fence")
	}

	links := doclinks.Links(page)

	want := []doclinks.Link{{7, "b.md#c"}, {7, "https://e.org"}, {8, "f.md"}}
	if len(links) != len(want) {
		t.Fatalf("Links: %v, want %v", links, want)
	}

	for i := range want {
		if links[i] != want[i] {
			t.Errorf("Links[%d] = %v, want %v", i, links[i], want[i])
		}
	}

	if links[1].Relative() || !links[0].Relative() {
		t.Error("Relative tells an address from a file wrong")
	}
}
