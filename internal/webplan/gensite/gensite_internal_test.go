package main

import (
	"encoding/json"
	"errors"
	"image/png"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/barejs"
)

// root is the checkout's, from this package's folder.
const root = "../../.."

// head is a page's as short as site takes it.
const head = `<head>
    <meta name="version" content="dev" />
    <link rel="manifest" href="manifest.webmanifest" />
    <link rel="icon" href="icons/icon-32.png" />
    <link rel="stylesheet" href="style.css" />
    <script type="module" src="app.js"></script>
  </head>
<a href="#plan"></a>
<a href=""></a>
`

// small are the files of a page as small as site takes them, with index's.
func small(index string) files {
	return files{
		"index.html":           []byte(index),
		"manifest.webmanifest": []byte("{}"),
		"icons/icon-32.png":    []byte("a PNG"),
		"style.css":            []byte("p {}"),
		"app.js": []byte(
			"import {\n  a,\n} from \"./page/a.js\";\nimport \"./b.js\";\n",
		),
		"page/a.js": []byte("export { b } from \"../b.js\";\n"),
		"b.js":      []byte("import \"./app.js\";\nconst s = 'import \"./gone.js\"';\n"),
		"unused.js": nil,
	}
}

// The page's links lead to the folder of its version, but for what keeps
// its address, and the scripts it imports, however far, are named in it.
func TestSite(t *testing.T) {
	t.Parallel()

	out, folder, err := site(small(head), `v1.2.0-3-g1a2b3c4 "&`)
	if err != nil {
		t.Fatal(err)
	}

	if !regexp.MustCompile(`^app-[0-9a-f]{12}$`).MatchString(folder) {
		t.Errorf("folder %s", folder)
	}

	want := strings.ReplaceAll(`<head>
    <meta name="version" content="v1.2.0-3-g1a2b3c4 &#34;&amp;" />
    <link rel="manifest" href="manifest.webmanifest" />
    <link rel="icon" href="icons/icon-32.png" />
    <link rel="stylesheet" href="FOLDER/style.css" />
    <script type="module" src="FOLDER/app.js"></script>
    <link rel="modulepreload" href="FOLDER/b.js" />
    <link rel="modulepreload" href="FOLDER/page/a.js" />
  </head>
<a href="#plan"></a>
<a href=""></a>
`, "FOLDER", folder)
	if got := string(out["index.html"]); got != want {
		t.Errorf("index.html:\n%s\nwant:\n%s", got, want)
	}

	for _, name := range []string{
		"manifest.webmanifest", "icons/icon-32.png",
		folder + "/style.css", folder + "/page/a.js", folder + "/unused.js",
	} {
		if _, ok := out[name]; !ok {
			t.Errorf("no %s", name)
		}
	}

	// What sha256sum says of a file without content.
	if list := string(out[folder+"/SHA256SUMS"]); strings.Count(list, "\n") != 5 ||
		!strings.HasSuffix(list, "\n"+
			"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855  unused.js\n") {
		t.Errorf("SHA256SUMS:\n%s", list)
	}
}

// The folder has another name for any other content, and the same for the
// same.
func TestSiteFolder(t *testing.T) {
	t.Parallel()

	seen := map[string]string{}

	for name, change := range map[string]func(f files){
		"as it is":      func(files) {},
		"another style": func(f files) { f["style.css"] = []byte("p { }") },
		"a file more":   func(f files) { f["c.js"] = nil },
		"a file less":   func(f files) { delete(f, "unused.js") },
		"a name in a file": func(f files) {
			f["style.css"] = []byte("p {}unused.js")
			delete(f, "unused.js")
		},
	} {
		given := small(head)
		change(given)

		_, folder, err := site(given, "v1")
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}

		if other, ok := seen[folder]; ok {
			t.Errorf("%s: the folder of %s, %s", name, other, folder)
		}

		seen[folder] = name

		// The version alone, and what keeps its address, change nothing.
		given["manifest.webmanifest"] = []byte("{ }")

		_, again, err := site(given, "v2")
		if err != nil || again != folder {
			t.Errorf("%s: %s, then %s: %v", name, folder, again, err)
		}
	}
}

// What would publish a broken page fails.
func TestSiteErrors(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name   string
		change func(f files)
		want   error
	}{
		{"no page", func(f files) { delete(f, index) }, errNoIndex},
		{"no version", func(f files) { f[index] = []byte("  </head>\n") }, errNoVersion},
		{"two versions", func(f files) { f[index] = []byte(head + head) }, errNoVersion},
		{"no head", func(f files) {
			f[index] = []byte(strings.ReplaceAll(head, headEnd, ""))
		}, errNoHead},
		{"a link to no file", func(f files) { delete(f, "style.css") }, errNoFile},
		{"an import of no file", func(f files) { delete(f, "b.js") }, errNoFile},
	} {
		given := small(head)
		tc.change(given)

		_, _, err := site(given, "v1")
		if !errors.Is(err, tc.want) {
			t.Errorf("%s: %v, want %v", tc.name, err, tc.want)
		}
	}
}

// made is the page of the checkout as make web builds it, with stand-ins
// for what Go builds, and the folder it is in.
func made(t *testing.T) (string, string) {
	t.Helper()

	dir := t.TempDir()
	out := filepath.Join(dir, "web")
	stand := filepath.Join(dir, "stand-in")

	err := os.WriteFile(stand, []byte("a stand-in"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	args := []string{
		stand + "=planner.wasm", stand + "=wasm_exec.js", stand + "=places.bin.gz",
		root + "/internal/webplan/testdata/example/airports.txt=airports.txt",
		root + "/internal/plugin/screenshots/fonts=fonts",
		root + "/internal/webplan/testdata/example=example",
		root + "/NOTICE.md=notice.txt",
	}

	_, err = run(out, "v1.2.0", filepath.Join(root, "web"), args)
	if err != nil {
		t.Fatal(err)
	}

	// Once more: a build goes over the one before. Only written, as the
	// icons take long to draw with the race detector and the coverage: that
	// what is the same gets the same folder, TestSiteFolder checks.
	err = tree(t, out).write(out)
	if err != nil {
		t.Fatal(err)
	}

	folders, err := filepath.Glob(filepath.Join(out, "app-*"))
	if err != nil || len(folders) != 1 {
		t.Fatalf("folders %v: %v", folders, err)
	}

	return out, folders[0]
}

// The checkout's page has all it needs, without the files of its checks:
// the icons of its manifest and links, of the sizes they say, the font,
// the example and the picture links to it show, at the page's address,
// which is the one pages.yml asks.
func TestPage(t *testing.T) {
	t.Parallel()

	out, folder := made(t)

	for _, name := range []string{
		"app.js", "planner.wasm", "wasm_exec.js", "airports.txt", "places.bin.gz", "notice.txt",
		"fonts/Inter-Regular.woff2", "fonts/OFL.txt", "example/EDKB-EDFE.flightplan",
	} {
		_, err := os.Stat(filepath.Join(folder, filepath.FromSlash(name)))
		if err != nil {
			t.Error(err)
		}
	}

	// Spaces are all that tools/ci/page.sh encodes for an address.
	names := regexp.MustCompile(`(?m)^[0-9a-f]{64} {2}[\w./ ()-]+\n`)
	if odd := names.ReplaceAllString(read(t, filepath.Join(folder, sums)), ""); odd != "" {
		t.Errorf("names that need more than their spaces encoded:\n%s", odd)
	}

	for _, name := range []string{"test", "planner.d.ts", "tsconfig.json"} {
		_, err := os.Stat(filepath.Join(folder, name))
		if err == nil {
			t.Errorf("%s is published", name)
		}
	}

	page := read(t, filepath.Join(out, "index.html"))
	sized := regexp.MustCompile(`href="(icons/[^"]+)"\s+sizes="(\d+)x`).
		FindAllStringSubmatch(page, -1)

	var manifest struct {
		Icons []struct {
			Src   string `json:"src"`
			Sizes string `json:"sizes"`
		} `json:"icons"`
	}

	err := json.Unmarshal([]byte(read(t, filepath.Join(out, "manifest.webmanifest"))), &manifest)
	if err != nil {
		t.Fatal(err)
	}

	for _, i := range manifest.Icons {
		size, _, _ := strings.Cut(i.Sizes, "x")
		sized = append(sized, []string{"", i.Src, size})
	}

	icons, err := os.ReadDir(filepath.Join(out, "icons"))
	if err != nil || len(sized) != len(icons)+1 {
		t.Errorf("%d icons linked, %d made: %v", len(sized), len(icons), err)
	}

	for _, i := range sized {
		width, height := pngSize(t, filepath.Join(out, filepath.FromSlash(i[1])))
		if width != i[2] || height != i[2] {
			t.Errorf("%s: %s x %s, linked as %s", i[1], width, height, i[2])
		}
	}

	address := meta(t, page, "og:url")
	workflow := read(t, root+"/.github/workflows/pages.yml")

	if !strings.Contains(workflow, "PAGE: "+address+"\n") {
		t.Errorf("pages.yml doesn't ask %s", address)
	}

	if size := meta(t, page, "planner-size"); size != strconv.Itoa(len("a stand-in")) {
		t.Errorf("planner.wasm of %s bytes", size)
	}

	picture, ok := strings.CutPrefix(meta(t, page, "og:image"), address)
	if !ok || !steady(picture) {
		t.Errorf("the picture %s isn't at an address that stays", picture)
	}

	width, height := pngSize(t, filepath.Join(out, picture))
	if width != meta(t, page, "og:image:width") || height != meta(t, page, "og:image:height") {
		t.Errorf("%s: %s x %s", picture, width, height)
	}

	// What search engines read says the same as what a link shows.
	if !strings.Contains(page, `<link rel="canonical" href="`+address+`"`) {
		t.Errorf("the page isn't told to be at %s alone", address)
	}

	var told struct {
		URL         string `json:"url"`
		Image       string `json:"image"`
		Name        string `json:"name"`
		Description string `json:"description"`
	}

	data := regexp.MustCompile(`(?s)<script type="application/ld\+json">(.*?)</script>`).
		FindStringSubmatch(page)
	if data == nil {
		t.Fatal("nothing for search engines")
	}

	err = json.Unmarshal([]byte(data[1]), &told)
	if err != nil {
		t.Fatal(err)
	}

	title := regexp.MustCompile(`<title>(.*?)</title>`).FindStringSubmatch(page)
	if told.URL != address || told.Image != meta(t, page, "og:image") ||
		title == nil || told.Name != title[1] || told.Description != meta(t, page, "description") {
		t.Errorf("search engines are told %+v", told)
	}
}

// The policy lets nothing in but the page's own files and the answers of
// SimBrief, Open-Meteo, metars.eu, EasyVFR and the branch of this repository
// with the GAFOR, and the pictures of the chart and the rain radar: a source
// more is to be thought about, and told in SECURITY.md.
func TestPolicy(t *testing.T) {
	t.Parallel()

	page := read(t, root+"/web/index.html")

	policy := regexp.MustCompile(`http-equiv="Content-Security-Policy"\s+content="([^"]+)"`).
		FindStringSubmatch(page)
	if policy == nil {
		t.Fatal("no policy")
	}

	want := []string{
		"base-uri 'none'",
		"connect-src 'self' https://www.simbrief.com https://api.open-meteo.com " +
			"https://metars.eu https://raw.githubusercontent.com https://dynam.easyvfr.stream https://auth.easyvfr.app",
		"default-src 'none'",
		"font-src 'self'",
		"form-action 'none'",
		"img-src 'self' https://nwy-tiles-api.prod.newaydata.com https://maps.dwd.de",
		"manifest-src 'self'",
		"require-trusted-types-for 'script'",
		"script-src 'self' 'wasm-unsafe-eval'",
		"style-src 'self'",
		"trusted-types worker",
		"worker-src 'self'",
	}

	got := strings.Split(policy[1], "; ")
	slices.Sort(got)

	if !slices.Equal(got, want) {
		t.Errorf("policy %q, want %q", got, want)
	}

	// Before anything it is to hold for.
	if first := strings.Index(page, policy[0]); first > strings.Index(page, "<link") ||
		first > strings.Index(page, "<script") {
		t.Error("the policy isn't first")
	}
}

// Arguments that aren't a file and a name in the page's folder fail, as do
// two files of a name, and a page without airports it can read.
func TestRunErrors(t *testing.T) {
	t.Parallel()

	web := filepath.Join(root, "web")

	for _, tc := range []struct {
		arg  string
		want error
	}{
		{"main.go", errArg},
		{"main.go=../main.go", errName},
		{"main.go=.", errName},
		{"main.go=app.js", errTwo},
		{"gone=gone", os.ErrNotExist},
		{"main.go=airports.txt", errPlanner},
		{"main.go=main.go", errNoFile},
	} {
		_, err := run(filepath.Join(t.TempDir(), "web"), "v1", web, []string{tc.arg})
		if !errors.Is(err, tc.want) {
			t.Errorf("%s: %v, want %v", tc.arg, err, tc.want)
		}
	}
}

// The page's scripts are published without their comments, on their lines,
// and what Go built beside them as it is.
func TestBare(t *testing.T) {
	t.Parallel()

	_, folder := made(t)

	was := read(t, root+"/web/app.js")
	got := read(t, filepath.Join(folder, "app.js"))

	if a, b := strings.Count(was, "\n"), strings.Count(got, "\n"); a != b {
		t.Errorf("app.js: %d lines, want %d", b, a)
	}

	if strings.Contains(got, "@param") || strings.Contains(got, "// ") || len(got) > len(was)*4/5 {
		t.Errorf("app.js: %d bytes of %d, with comments", len(got), len(was))
	}

	if got := read(t, filepath.Join(folder, "wasm_exec.js")); got != "a stand-in" {
		t.Errorf("wasm_exec.js: %q", got)
	}

	given := files{"a.js": []byte("a(); /* b"), "c.css": []byte("/* d */")}

	err := given.bare()
	if !errors.Is(err, barejs.ErrOpen) || !strings.Contains(err.Error(), "a.js") {
		t.Errorf("a comment without an end: %v", err)
	}
}

// read is the text of the file at p, a path with slashes.
func read(t *testing.T, p string) string {
	t.Helper()

	b, err := os.ReadFile(filepath.FromSlash(p))
	if err != nil {
		t.Fatal(err)
	}

	return string(b)
}

// pngSize is the width and the height of the PNG at p, as a page has them.
func pngSize(t *testing.T, p string) (string, string) {
	t.Helper()

	c, err := png.DecodeConfig(strings.NewReader(read(t, p)))
	if err != nil {
		t.Fatalf("%s: %v", path.Base(filepath.ToSlash(p)), err)
	}

	return strconv.Itoa(c.Width), strconv.Itoa(c.Height)
}

// meta is what page has for the property, or for the name.
func meta(t *testing.T, page, property string) string {
	t.Helper()

	content := regexp.MustCompile(`(?:property|name)="` + property + `"\s+content="([^"]+)"`).
		FindStringSubmatch(page)
	if content == nil {
		t.Fatalf("no %s", property)
	}

	return content[1]
}
