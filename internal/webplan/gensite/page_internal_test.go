package main

import (
	"bytes"
	"compress/gzip"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"sync"
	"testing"
)

// pages is GitHub Pages with the planner's page as last published: only
// that, and, for a while, a cache's older answers.
type pages struct {
	mu sync.Mutex
	// site are the files published.
	site files
	// stale is how many more times index.html comes as cached, of a
	// publication before.
	stale  int
	cached []byte
	// asked are the paths asked for.
	asked map[string]bool
}

// base is where the page is on its host.
const base = "/skydemon-connect/"

func (p *pages) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	p.mu.Lock()
	defer p.mu.Unlock()

	name, ok := strings.CutPrefix(r.URL.Path, base)
	if name == "" {
		name = index
	}

	p.asked[name] = true

	data, found := p.site[name]
	if !ok || !found {
		http.NotFound(w, r)

		return
	}

	// A query makes it an address no cache has.
	if name == index && r.URL.RawQuery == "" && p.stale > 0 {
		p.stale--
		data = p.cached
	}

	kind := "application/octet-stream"
	if path.Ext(name) == ".wasm" {
		kind = "application/wasm"
	}

	w.Header().Set("Content-Type", kind)

	if strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		var b bytes.Buffer

		z := gzip.NewWriter(&b)
		_, _ = z.Write(data)
		_ = z.Close()
		data = b.Bytes()

		w.Header().Set("Content-Encoding", "gzip")
	}

	_, _ = w.Write(data)
}

// publish puts site in place of what was published, whose index.html a
// cache gives stale times more.
func (p *pages) publish(site files, stale int) {
	p.mu.Lock()
	defer p.mu.Unlock()

	p.cached = p.site[index]
	p.site, p.stale, p.asked = site, stale, map[string]bool{}
}

// host is a server of a page not published yet, and its address.
func host(t *testing.T) (*pages, string) {
	t.Helper()

	if runtime.GOOS != "linux" {
		t.Skip("page.sh runs on GitHub's Linux")
	}

	p := &pages{asked: map[string]bool{}}
	server := httptest.NewServer(p)
	t.Cleanup(server.Close)

	return p, server.URL + base
}

// script is tools/ci/page.sh with args.
func script(t *testing.T, args ...string) *exec.Cmd {
	t.Helper()

	//nolint:gosec // the script under test
	cmd := exec.CommandContext(t.Context(), root+"/tools/ci/page.sh", args...)

	cmd.Env = append(os.Environ(), "no_proxy=127.0.0.1")

	return cmd
}

// ask runs tools/ci/page.sh, without the waits it has for Pages, and
// returns what it says, what it sets, and its error.
func ask(t *testing.T, args ...string) (string, string, error) {
	t.Helper()

	outputs := filepath.Join(t.TempDir(), "output")

	cmd := script(t, args...)
	cmd.Env = append(cmd.Env, "WAIT=2", "STEP=1", "GITHUB_OUTPUT="+outputs)

	said, err := cmd.CombinedOutput()
	set, _ := os.ReadFile(outputs)

	return string(said), string(set), err
}

// built is the page as make web builds it, with style as its style.
func built(t *testing.T, style string) (string, files, string) {
	t.Helper()

	given := small(head + `<meta content="https://example.com/social.png" />` + "\n")
	given["style.css"] = []byte(style)
	given["example/D (E).aircraft"] = []byte("a name with spaces")
	given["planner.wasm"] = []byte("Go")
	// Neither has a link of its own.
	given["social.png"] = []byte("a PNG")
	given["sw.js"] = nil
	given["manifest.webmanifest"] = []byte(`{"icons": [{"src": "icons/maskable-192.png"}]}`)
	given["icons/maskable-192.png"] = []byte("a PNG")

	// Of one version, as a commit published twice.
	site, folder, err := site(given, "v1.2.0")
	if err != nil {
		t.Fatal(err)
	}

	out := filepath.Join(t.TempDir(), "web")

	err = site.write(out)
	if err != nil {
		t.Fatal(err)
	}

	return out, site, folder
}

// tree are the files at dir.
func tree(t *testing.T, dir string) files {
	t.Helper()

	found := files{}

	err := found.addTree(dir, "", func(string) bool { return true })
	if err != nil {
		t.Fatal(err)
	}

	return found
}

// The page published before stays online with all its files beside the new
// one, but not the one before that.
func TestKeep(t *testing.T) {
	t.Parallel()

	pages, address := host(t)
	first, _, folder1 := built(t, "p {}")

	said, set, err := ask(t, "keep", address, first)
	if err != nil || !strings.Contains(said, "::warning::no page to keep the files of") ||
		set != "folder="+folder1+"\n" {
		t.Fatalf("the first time: %v, %q, %s", err, set, said)
	}

	pages.publish(tree(t, first), 0)

	second, _, folder2 := built(t, "h1 {}")

	said, set, err = ask(t, "keep", address, second)
	if err != nil || strings.Contains(said, "::") || set != "folder="+folder2+"\n" {
		t.Fatalf("the second time: %v, %q, %s", err, set, said)
	}

	// All that the first one's index.html, of a cache, asks for.
	kept := tree(t, second)

	for name, data := range tree(t, first) {
		if strings.HasPrefix(name, folder1) && !bytes.Equal(kept[name], data) {
			t.Errorf("%s isn't kept as it was", name)
		}
	}

	// Pages needs all to be readable by anyone.
	for name := range kept {
		for p := filepath.Join(second, name); p != second; p = filepath.Dir(p) {
			info, err := os.Stat(p)
			if err != nil {
				t.Fatal(err)
			}

			want := os.FileMode(fileMode)
			if info.IsDir() {
				want = dirMode
			}

			if mode := info.Mode().Perm(); mode&want&0o555 != want&0o555 {
				t.Errorf("%s: %v", p, mode)
			}
		}
	}

	// A cache still has the first one's index.html.
	pages.publish(kept, 1)

	third, _, folder3 := built(t, "h2 {}")

	said, _, err = ask(t, "keep", address, third)
	if err != nil {
		t.Fatalf("the third time: %v, %s", err, said)
	}

	want := []string{folder2, folder3}
	slices.Sort(want)

	if got := folders(t, third); !slices.Equal(got, want) {
		t.Errorf("folders %v, want %v", got, want)
	}

	// Once more what is published.
	again, _, _ := built(t, "h1 {}")

	said, _, err = ask(t, "keep", address, again)
	if err != nil || strings.Contains(said, "::") || len(folders(t, again)) != 1 {
		t.Errorf("the same once more: %v, %v, %s", err, folders(t, again), said)
	}
}

// folders are the names of those of versions in out.
func folders(t *testing.T, out string) []string {
	t.Helper()

	found, err := filepath.Glob(filepath.Join(out, "app-*"))
	if err != nil {
		t.Fatal(err)
	}

	for i, f := range found {
		found[i] = filepath.Base(f)
	}

	return found
}

// Of a page published before that isn't whole, or not as it was made,
// nothing is kept, and the new one is published all the same.
func TestKeepNothing(t *testing.T) {
	t.Parallel()

	_, whole, folder := built(t, "p {}")

	for _, tc := range []struct {
		name   string
		change func(site files)
	}{
		{"no list", func(site files) { delete(site, folder+"/SHA256SUMS") }},
		{"a file gone", func(site files) { delete(site, folder+"/page/a.js") }},
		{"a file changed", func(site files) { site[folder+"/app.js"] = []byte("else") }},
		{"a list changed", func(site files) {
			site[folder+"/SHA256SUMS"] = regexp.MustCompile(`(?m)^.* {2}app\.js\n`).
				ReplaceAll(site[folder+"/SHA256SUMS"], nil)
		}},
		{"a file outside the folder", func(site files) {
			list := files{"../social.png": site["social.png"]}.list()
			site[folderOf(list)+"/SHA256SUMS"] = list
			site[index] = bytes.ReplaceAll(site[index], []byte(folder), []byte(folderOf(list)))
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			pages, address := host(t)
			site := maps.Clone(whole)
			tc.change(site)
			pages.publish(site, 0)

			out, want, _ := built(t, "h1 {}")

			said, _, err := ask(t, "keep", address, out)
			if err != nil || !strings.Contains(said, "::warning::app-") {
				t.Errorf("%v, %s", err, said)
			}

			if !maps.EqualFunc(tree(t, out), want, bytes.Equal) {
				t.Errorf("the new page is another: %v", folders(t, out))
			}
		})
	}
}

// The check waits for the very page that was built, also where the one
// before is of the same version, and looks at every file of it.
func TestCheck(t *testing.T) {
	t.Parallel()

	pages, address := host(t)
	_, before, folder1 := built(t, "p {}")
	_, site, folder2 := built(t, "h1 {}")

	pages.publish(before, 0)

	said, _, err := ask(t, "check", address, folder2)
	if err == nil || !strings.Contains(said, "::error::"+address+" has "+folder1+", not "+folder2) {
		t.Errorf("the one before alone: %v, %s", err, said)
	}

	pages.publish(site, 1)

	said, _, err = ask(t, "check", address, folder2)
	if err != nil || strings.Contains(said, "::") ||
		!strings.Contains(said, folder1+", not "+folder2+" yet") ||
		!strings.Contains(said, " bytes, application/wasm, gzip\n") {
		t.Errorf("the one before from a cache first: %v, %s", err, said)
	}

	pages.mu.Lock()
	asked := pages.asked
	pages.mu.Unlock()

	for name := range site {
		if !asked[name] {
			t.Errorf("%s isn't asked for", name)
		}

		if name == index {
			continue
		}

		without := maps.Clone(site)
		delete(without, name)
		pages.publish(without, 0)

		said, _, err = ask(t, "check", address, folder2)
		if err == nil || !strings.Contains(said, "not there") {
			t.Errorf("without %s: %v, %s", name, err, said)
		}
	}
}

// Of what the published page says it is, page.sh makes a commit of the
// checkout, for changes.sh, or nothing.
func TestCommit(t *testing.T) {
	t.Parallel()

	pages, address := host(t)

	newest, err := exec.CommandContext(t.Context(), "git", "rev-parse", "HEAD").Output()
	if err != nil {
		t.Skipf("no commit to compare with: %v", err)
	}

	for version, want := range map[string]string{
		"": "", "v1.2.0-3-g0000000": "", "--all": "",
		"v1.2.0-3-g" + string(newest[:9]): string(newest),
	} {
		_, site, _ := built(t, "p {}")
		site[index] = bytes.ReplaceAll(site[index], []byte("v1.2.0"), []byte(version))
		pages.publish(site, 0)

		got := commit(t, address)
		if got != want {
			t.Errorf("version %q: commit %q, want %q", version, got, want)
		}
	}

	pages.publish(nil, 0)

	if got := commit(t, address); got != "" {
		t.Errorf("no page: commit %q", got)
	}
}

// commit is what page.sh prints of the page at address.
func commit(t *testing.T, address string) string {
	t.Helper()

	out, err := script(t, "commit", address).Output()
	if err != nil {
		t.Error(err)
	}

	return string(out)
}
