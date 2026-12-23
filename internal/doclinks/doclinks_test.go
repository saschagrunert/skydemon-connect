package doclinks_test

import (
	"io/fs"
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

// blob is the address of main's files on GitHub: a link that starts with
// it is to a file of the checkout too.
const blob = "https://github.com/saschagrunert/skydemon-connect/blob/main/"

// blobRE is a link to main's file on GitHub, its path, and its anchor, if
// any, also after a string concatenated, e.g. ".../reference.md" +
// `#add-it-by-hand`, in a .go or .yml file.
var blobRE = regexp.MustCompile(regexp.QuoteMeta(blob) +
	`([^#\s"')\\` + "`" + `]+)(?:["` + "`" + `]\s*\+\s*["` + "`" + `])?(?:#([\w-]+))?`)

// pageRE is a page's path that make bundle zips as it is: a space would
// make two files of it, and two names that differ in case alone are one
// file on Windows.
var pageRE = regexp.MustCompile(`^([A-Z]+|docs/[a-z0-9-]+)\.md$`)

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

// Each relative link of the pages, and each to main's files on GitHub, is
// to a file of the checkout, and to an anchor it has, and make bundle
// takes the pages' names, see pageRE.
func TestPagesLinks(t *testing.T) {
	t.Parallel()

	anchors := anchorsOf(t)
	relative, absolute := 0, 0

	for _, p := range pages(t) {
		if !pageRE.MatchString(p) {
			t.Errorf("%s: a name make bundle may not take", p)
		}

		for _, l := range doclinks.Links(read(t, p)) {
			where := p + ":" + strconv.Itoa(l.Line) + " " + l.Target

			if rest, ok := strings.CutPrefix(l.Target, blob); ok {
				file, anchor, _ := strings.Cut(rest, "#")
				check(t, where, file, anchor, anchors)

				absolute++

				continue
			}

			if !l.Relative() {
				continue
			}

			file, anchor, _ := strings.Cut(l.Target, "#")

			target := p
			if file != "" {
				target = path.Join(path.Dir(p), file)
			}

			check(t, where, target, anchor, anchors)

			relative++
		}
	}

	if relative == 0 || absolute == 0 {
		t.Errorf("%d relative links and %d to main's files read", relative, absolute)
	}
}

// goFiles are the checkout's .go files but tests, by their paths with a
// slash, leaving out folders of a dot, e.g. .git and the worktrees in
// .claude, and build.
func goFiles(t *testing.T) []string {
	t.Helper()

	var files []string

	err := fs.WalkDir(os.DirFS(root), ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}

		name := d.Name()
		if d.IsDir() {
			skip := strings.HasPrefix(name, ".") || name == "build" || name == "testdata"
			if p != "." && skip {
				return fs.SkipDir
			}

			return nil
		}

		if strings.HasSuffix(name, ".go") && !strings.HasSuffix(name, "_test.go") {
			files = append(files, p)
		}

		return nil
	})
	if err != nil {
		t.Fatal(err)
	}

	return files
}

// githubFiles are the workflows' and the issue forms' YAML files, which
// may point at a page too.
func githubFiles(t *testing.T) []string {
	t.Helper()

	var files []string

	err := fs.WalkDir(os.DirFS(root), ".github", func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}

		if !d.IsDir() && (strings.HasSuffix(p, ".yml") || strings.HasSuffix(p, ".yaml")) {
			files = append(files, p)
		}

		return nil
	})
	if err != nil {
		t.Fatal(err)
	}

	return files
}

// The pages and anchors the workflows, the issue forms and the code point
// at are of the checkout: the release notes', the settings file's, the
// options' help and Help's, in every YAML file of .github and every
// .go file but tests.
func TestCodeAnchors(t *testing.T) {
	t.Parallel()

	anchors := anchorsOf(t)
	docsRE := regexp.MustCompile(`\$\{docs\}/([^)#\s"]+)(?:#([^)\s"]+))?`)
	docsURLRE := regexp.MustCompile(`docsURL\("([^"]+)", "([^"]+)"\)`)

	files := append(githubFiles(t), goFiles(t)...)
	pointing := map[string]bool{}

	for _, file := range files {
		text := read(t, file)

		for _, re := range []*regexp.Regexp{blobRE, docsRE, docsURLRE} {
			for _, m := range re.FindAllStringSubmatch(text, -1) {
				check(t, file+": "+m[0], m[1], m[2], anchors)

				pointing[file] = true
			}
		}
	}

	// Those known to point at a page, lest a pattern stop matching.
	for _, file := range []string{
		".github/workflows/release.yml",
		".github/ISSUE_TEMPLATE/config.yml",
		"internal/settingsfile/settingsfile.go",
		"cmd/skydemon-connect/flags.go",
		"cmd/skydemon-connect/trayrun.go",
		"internal/exexml/exexml.go",
	} {
		if !pointing[file] {
			t.Errorf("%s points at no page", file)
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
