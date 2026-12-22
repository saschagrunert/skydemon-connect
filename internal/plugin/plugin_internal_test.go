package plugin

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// msfs makes an MSFS user folder whose UserCfg.opt names a packages folder
// with a Community folder, as MSFS writes it, and returns both.
func msfs(t *testing.T) (string, string) {
	t.Helper()

	user, packages := t.TempDir(), t.TempDir()
	community := filepath.Join(packages, "Community")

	err := os.Mkdir(community, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	cfg := "Version 75\r\n{Graphics\r\n\tVersion 1.1\r\n}\r\nInstalledPackagesPath \"" + packages + "\"\r\n"

	err = os.WriteFile(filepath.Join(user, userCfg), []byte(cfg), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	return user, community
}

func installOnce(t *testing.T, user, version string) Result {
	t.Helper()

	return installWith(t, user, version, true)
}

// testToken is the token the tests install with.
const testToken = "00112233445566778899aabbccddeeff"

// installOf is installAs, of version with token.
func installOf(
	userDirs []string,
	version, token string,
	replace bool,
	owners *Owners,
) []Result {
	own := thisCopy{version: version, token: token, failed: ""}

	return installAs(own, userDirs, replace, owners)
}

func installWith(t *testing.T, user, version string, replace bool) Result {
	t.Helper()

	r := installOf([]string{user}, version, testToken, replace, nil)
	if len(r) != 1 {
		t.Fatalf("results %+v", r)
	}

	return r[0]
}

// The package is its four tracked files alone: a stray file left in the
// working tree, e.g. an editor's backup, would be installed and change
// the ID, so that the exe no longer matches the release's.
func TestPackageFiles(t *testing.T) {
	t.Parallel()

	content, _, err := files()
	if err != nil {
		t.Fatal(err)
	}

	want := []string{
		"html_ui/Plugins/skydemon-connect.xml",
		"html_ui/SkyDemonConnect/route-plugin.js",
		"html_ui/efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
		"html_ui/efb_ui/efb_apps/SkyDemonConnect/icon.svg",
	}
	if got := slices.Sorted(maps.Keys(content)); !slices.Equal(got, want) {
		t.Errorf("package files %q, want %q: remove any other file in %s", got, want, root)
	}
}

func TestInstall(t *testing.T) {
	t.Parallel()

	user, community := msfs(t)

	r := installOnce(t, user, "v0.2.0-3-gabcdef")
	if r.Err != nil || !r.Changed || r.Community != community {
		t.Fatalf("first install %+v", r)
	}

	target := filepath.Join(community, Name)

	content, id, err := files()
	if err != nil {
		t.Fatal(err)
	}

	if id == "" || id != ID() {
		t.Errorf("ID %q, files say %q", ID(), id)
	}

	js := string(content["html_ui/SkyDemonConnect/route-plugin.js"])
	if strings.Contains(js, idPlaceholder) || !strings.Contains(js, `"`+id+`"`) {
		t.Error("plugin without its ID")
	}

	// Installed with the token, which the ID doesn't depend on.
	content = withToken(content, testToken)

	for _, name := range []string{routeScript, efbScript} {
		js := string(content[strings.TrimPrefix(name, root+"/")])
		if strings.Contains(js, tokenPlaceholder) || !strings.Contains(js, `"`+testToken+`"`) {
			t.Errorf("%s without the token", name)
		}
	}

	for name, want := range content {
		got, err := os.ReadFile(filepath.Join(target, filepath.FromSlash(name)))
		if err != nil || !bytes.Equal(got, want) {
			t.Errorf("%s: %v", name, err)
		}
	}

	man, err := readManifest(target)
	if err != nil || man.Creator != creator || man.PackageVersion != "0.2.0" ||
		man.ContentType != "MISC" {
		t.Errorf("manifest %+v, %v", man, err)
	}

	// The stamp says the whole version.
	if s := readStamp(target); s.Version != "v0.2.0-3-gabcdef" || s.Token != testToken {
		t.Errorf("stamp %+v", s)
	}

	var layout struct {
		Content []layoutEntry `json:"content"`
	}

	b, err := os.ReadFile(filepath.Join(target, "layout.json"))
	if err == nil {
		err = json.Unmarshal(b, &layout)
	}

	all := stamped(content, "v0.2.0-3-gabcdef", testToken)
	if err != nil || len(layout.Content) != len(all) {
		t.Fatalf("layout %s, %v", b, err)
	}

	total := 0

	for i, e := range layout.Content {
		if len(all[e.Path]) != e.Size || (i > 0 && layout.Content[i-1].Path >= e.Path) {
			t.Errorf("layout entry %+v", e)
		}

		total += e.Size
	}

	if man.TotalPackageSize != fmt.Sprintf("%020d", total) {
		t.Errorf("total size %s, want %d", man.TotalPackageSize, total)
	}
}

// An installed package is left alone while up to date, and replaced when
// its files changed, unless told not to.
func TestInstallUpdate(t *testing.T) {
	t.Parallel()

	user, community := msfs(t)
	target := filepath.Join(community, Name)

	if r := installOnce(t, user, "v0.2.0"); r.Err != nil || !r.Changed {
		t.Fatalf("first install %+v", r)
	}

	// Up to date: nothing to do.
	if r := installOnce(t, user, "v0.2.0"); r.Err != nil || r.Changed {
		t.Errorf("second install %+v", r)
	}

	// A new SkyDemonConnect version with the same files: its manifest
	// says the new one, for the next to tell which is newer.
	if r := installWith(t, user, "v0.2.1", false); r.Err != nil || r.Changed || !r.Outdated {
		t.Errorf("new version, not replacing %+v", r)
	}

	if r := installOnce(t, user, "v0.3.0"); r.Err != nil || !r.Changed {
		t.Errorf("new version %+v", r)
	}

	if m, _ := readManifest(target); m.PackageVersion != "0.3.0" {
		t.Errorf("version %q after a new one", m.PackageVersion)
	}

	// A changed file is replaced.
	script := filepath.Join(target, "html_ui", "SkyDemonConnect", "route-plugin.js")

	err := os.WriteFile(script, []byte("old"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	// With MSFS running it is left for later, but reported.
	if r := installWith(t, user, "v0.3.0", false); r.Err != nil || r.Changed || !r.Outdated {
		t.Errorf("not replacing %+v", r)
	}

	if b, _ := os.ReadFile(script); string(b) != "old" {
		t.Error("replaced while told not to")
	}

	if r := installOnce(t, user, "v0.3.0"); r.Err != nil || !r.Changed || r.Outdated {
		t.Errorf("after a change %+v", r)
	}

	if b, _ := os.ReadFile(script); string(b) == "old" {
		t.Error("changed file kept")
	}

	if m, _ := readManifest(target); m.PackageVersion != "0.3.0" {
		t.Errorf("version %q", m.PackageVersion)
	}

	if left, _ := filepath.Glob(filepath.Join(community, ".*")); len(left) > 0 {
		t.Errorf("left behind %v", left)
	}

	// Without its layout.json MSFS loads nothing of it: installed again.
	err = os.Remove(filepath.Join(target, "layout.json"))
	if err != nil {
		t.Fatal(err)
	}

	if r := installOnce(t, user, "v0.3.0"); r.Err != nil || !r.Changed {
		t.Errorf("without layout.json %+v", r)
	}
}

// A missing package is installed also while MSFS runs: MSFS doesn't know
// it yet.
func TestInstallNewWhileRunning(t *testing.T) {
	t.Parallel()

	user, community := msfs(t)

	if r := installWith(t, user, "v1.0.0", false); r.Err != nil || !r.Changed || r.Outdated {
		t.Errorf("install %+v", r)
	}

	_, err := os.Stat(filepath.Join(community, Name, "layout.json"))
	if err != nil {
		t.Error(err)
	}
}

// A newer package, e.g. of a newer copy sharing the packages folder, is
// left alone by an older SkyDemonConnect, unless its files are the same,
// and reported as foreign, with what to do; a development build goes by
// the files alone.
func TestInstallLeavesNewerAlone(t *testing.T) {
	t.Parallel()

	user, community := msfs(t)
	target := filepath.Join(community, Name)

	if r := installOnce(t, user, "v1.3.0"); r.Err != nil || !r.Changed {
		t.Fatalf("install %+v", r)
	}

	// The same files: up to date, the newer stamp kept.
	if r := installOnce(t, user, "v1.2.0"); r.Err != nil || r.Changed || r.Outdated || r.Foreign {
		t.Errorf("same files %+v", r)
	}

	changeScript(t, target)

	for _, version := range []string{"v1.2.9", "v1.2.9-3-gabcdef", "v1.3.0-rc.2"} {
		r := installOnce(t, user, version)
		if !errors.Is(r.Err, errNewer) || r.Changed || r.Outdated || !r.Foreign {
			t.Errorf("%s: %+v", version, r)
		}

		if r.Err != nil && (!strings.Contains(r.Err.Error(), "(v1.3.0, this one's "+version+")") ||
			!strings.Contains(r.Err.Error(), "update this copy of SkyDemonConnect")) {
			t.Errorf("%s: %v", version, r.Err)
		}
	}

	if !changed(t, target) || readStamp(target).Version != "v1.3.0" {
		t.Error("newer package replaced")
	}

	// A development build replaces what differs.
	if r := installOnce(t, user, "dev"); r.Err != nil || !r.Changed {
		t.Errorf("development build %+v", r)
	}
}

// The package of the version whose update failed is replaced by the old
// version put back, also as an install cut off left it, once MSFS is
// closed; that of any other newer version stays.
func TestUpkeepAfterFailedUpdate(t *testing.T) {
	t.Parallel()

	for _, manifest := range []bool{true, false} {
		user, community := msfs(t)
		target := filepath.Join(community, Name)

		if r := installOnce(t, user, "v1.3.0"); r.Err != nil || !r.Changed {
			t.Fatalf("install %+v", r)
		}

		changeScript(t, target)

		if !manifest {
			err := os.Remove(filepath.Join(target, manifestName))
			if err != nil {
				t.Fatal(err)
			}
		}

		u := &Upkeep{
			Dirs: []string{user}, Version: "v1.2.0", Token: testToken, Log: testutil.Log(t),
		}

		for _, failed := range []string{"", "v1.2.5", "v1.4.0"} {
			u.Failed = failed

			if st := u.Install(true); st.Installed || !changed(t, target) {
				t.Errorf("manifest %v, the update to %q failed: %+v", manifest, failed, st)
			}
		}

		u.Failed = "v1.3.0"

		if st := u.Install(false); !st.Later || !changed(t, target) {
			t.Errorf("manifest %v, while MSFS runs: %+v", manifest, st)
		}

		if st := u.Install(true); !st.Installed || !st.Current || changed(t, target) ||
			readStamp(target).Version != "v1.2.0" {
			t.Errorf("manifest %v, not replaced: %+v", manifest, st)
		}
	}
}

// A pre-release is older than its release, a build after a tag newer
// than the tag, so that two copies of these don't replace each other's
// package at each start.
func TestInstallOrdersBuilds(t *testing.T) {
	t.Parallel()

	user, community := msfs(t)
	target := filepath.Join(community, Name)

	if r := installOnce(t, user, "v1.3.0-rc.1"); r.Err != nil || !r.Changed {
		t.Fatalf("install %+v", r)
	}

	for _, c := range []struct {
		version string
		replace bool
	}{
		{"v1.3.0-rc.2", true},
		{"v1.3.0-rc.1", false},
		{"v1.3.0", true},
		{"v1.3.0-rc.2", false},
		{"v1.3.0-5-gabcdef", true},
		{"v1.3.0", false},
		{"v1.3.0-12-g0123456", true},
		{"v1.3.0-5-gabcdef", false},
	} {
		changeScript(t, target)

		r := installOnce(t, user, c.version)
		if c.replace && (r.Err != nil || !r.Changed) ||
			!c.replace && (!errors.Is(r.Err, errNewer) || r.Changed || !r.Foreign) {
			t.Errorf("%s: %+v", c.version, r)
		}
	}
}

// Of the same version, this copy's files win where they differ: another
// build's, e.g. a development build amended after a tag, or damaged ones.
func TestInstallSameVersion(t *testing.T) {
	t.Parallel()

	content, _, err := files()
	if err != nil {
		t.Fatal(err)
	}

	content = withToken(content, testToken)
	user, community := msfs(t)
	target := filepath.Join(community, Name)

	for _, version := range []string{"v1.3.0", "v1.3.0-1-gabcdef", "v1.3.0-1-gabcdef-dirty"} {
		if r := installOnce(t, user, version); r.Err != nil {
			t.Fatalf("%s: install %+v", version, r)
		}

		changeScript(t, target)

		r := installOnce(t, user, version)
		if r.Err != nil || !r.Changed || r.Foreign || !holds(target, content) {
			t.Errorf("%s: %+v", version, r)
		}
	}
}

// A package of an older SkyDemonConnect, without a stamp, goes by its
// manifest's numbers.
func TestInstallWithoutStamp(t *testing.T) {
	t.Parallel()

	user, community := msfs(t)
	target := filepath.Join(community, Name)

	for _, c := range []struct {
		manifest string
		newer    bool
	}{{"1.2.9", false}, {"1.3.0", false}, {"1.3.1", true}} {
		if r := installOnce(t, user, "v1.3.0"); r.Err != nil {
			t.Fatalf("install %+v", r)
		}

		changeScript(t, target)
		unstamp(t, target, c.manifest)

		r := installOnce(t, user, "v1.3.0-rc.1")
		if c.newer {
			if !errors.Is(r.Err, errNewer) || r.Changed || !r.Foreign ||
				!strings.Contains(r.Err.Error(), "(1.3.1, this one's v1.3.0-rc.1)") {
				t.Errorf("manifest %s: %+v", c.manifest, r)
			}

			continue
		}

		if r.Err != nil || !r.Changed {
			t.Errorf("manifest %s: %+v", c.manifest, r)
		}
	}
}

// unstamp makes the package in target one an older SkyDemonConnect
// installed, without a stamp, its manifest saying version.
func unstamp(t *testing.T, target, version string) {
	t.Helper()

	man, err := readManifest(target)
	if err != nil {
		t.Fatal(err)
	}

	man.PackageVersion = version

	b, err := json.Marshal(man)
	if err == nil {
		err = os.WriteFile(filepath.Join(target, manifestName), b, 0o600)
	}

	if err == nil {
		err = os.Remove(filepath.Join(target, stampName))
	}

	if err != nil {
		t.Fatal(err)
	}
}

// changeScript changes the route plugin's script of the package in target, as
// another build's or a damaged one.
func changeScript(t *testing.T, target string) {
	t.Helper()

	err := os.WriteFile(filepath.Join(target, filepath.FromSlash(routeScript[len(root)+1:])),
		[]byte("changed"), 0o600)
	if err != nil {
		t.Fatal(err)
	}
}

// changed reports whether the package in target has the script of
// changeScript.
func changed(t *testing.T, target string) bool {
	t.Helper()

	b, _ := os.ReadFile(filepath.Join(target, filepath.FromSlash(routeScript[len(root)+1:])))

	return string(b) == "changed"
}

func TestCompareVersions(t *testing.T) {
	t.Parallel()

	for _, c := range []struct {
		a, b string
		want int
	}{
		{"1.2.3", "1.2.3", 0},
		{"v1.2.3", "1.2.3", 0},
		{"1.2.3", "1.10.0", -1},
		{"2.0.0", "1.99.99", 1},
		{"0.0.0", "0.0.1", -1},
		{"", "0.0.0", 0},
		{"junk", "0.1.0", -1},
		{"99999999999999999999.0.0", "0.0.0", 0},
		{"v1.3.0-rc.1", "v1.3.0", -1},
		{"v1.3.0-rc.1", "v1.3.0-rc.2", -1},
		{"v1.3.0-rc.2", "v1.3.0-rc.10", -1},
		{"v1.3.0-beta", "v1.3.0-rc.1", -1},
		{"v1.3.0-rc", "v1.3.0-rc.1", -1},
		{"v1.3.0-1", "v1.3.0-rc", -1},
		{"v1.3.0-rc.1-4-gabcdef", "v1.3.0-rc.1", 1},
		{"v1.3.0-rc.1-4-gabcdef", "v1.3.0", -1},
		{"v1.3.0-5-gabcdef", "v1.3.0", 1},
		{"v1.3.0-5-gabcdef", "v1.3.0-12-g0123456", -1},
		{"v1.3.0-5-gabcdef-dirty", "v1.3.0-5-gabcdef", 0},
		{"v1.3.0-5-gabcdef", "v1.3.1-rc.1", -1},
		{"1.3.0+meta", "1.3.0", 0},
		{"v1.3.0-beta-2", "v1.3.0", -1},
		{"v1.3.0-rc-1", "v1.3.0", -1},
		{"v1.3.0-beta-2", "v1.3.0-rc-1", -1},
		{"v1.3.0-rc-1", "v1.3.0-rc.1", 1},
		{"v1.3.0-rc-1-3-gabcdef", "v1.3.0-rc-1", 1},
		{"v1.3.0-rc-1-3-gabcdef-dirty", "v1.3.0", -1},
		{"v1.3.0-beta-2", "v1.2.9-5-gabcdef", 1},
		{"v1.3.0-rc.1+build", "v1.3.0-rc.1", 0},
		{"v1.3.0-rc.1+build", "v1.3.0-rc.2", -1},
		{"v1.3.0-rc.1+build.5", "v1.3.0", -1},
		{"v1.3.0-5-gabcdef+build", "v1.3.0", 1},
		{"v1.3.0-rc.-1", "v1.3.0-rc.1", 1},
		{"v1.3.0-rc.-1", "v1.3.0-rc.a", -1},
		{"v1.3.0-rc.99999999999999999999", "v1.3.0-rc.2", 1},
	} {
		if got := compareVersions(c.a, c.b); got != c.want {
			t.Errorf("compareVersions(%q, %q) = %d, want %d", c.a, c.b, got, c.want)
		}

		if got := compareVersions(c.b, c.a); got != -c.want {
			t.Errorf("compareVersions(%q, %q) = %d, want %d", c.b, c.a, got, -c.want)
		}
	}
}

// A packages folder below a user name with an umlaut, written in the ANSI
// code page.
func TestCommunityFolderANSI(t *testing.T) {
	t.Parallel()

	user, base := t.TempDir(), t.TempDir()
	community := filepath.Join(base, "Jürgen", "Packages", "Community")

	err := os.MkdirAll(community, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	ansi := strings.ReplaceAll(filepath.Join(base, "Jürgen", "Packages"), "ü", "\xfc")

	err = os.WriteFile(filepath.Join(user, userCfg),
		[]byte("InstalledPackagesPath \""+ansi+"\"\r\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	got, err := communityFolder(user)
	if err != nil || got != community {
		t.Errorf("got %q, %v; want %q", got, err, community)
	}
}

func TestInstallLeavesOthersAlone(t *testing.T) {
	t.Parallel()

	user, community := msfs(t)
	target := filepath.Join(community, Name)

	err := os.MkdirAll(target, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	err = os.WriteFile(filepath.Join(target, "manifest.json"),
		[]byte(`{"creator":"Someone"}`), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	if r := installOnce(t, user, "v1.0.0"); !errors.Is(r.Err, errNotOurs) || r.Changed ||
		!r.Foreign {
		t.Errorf("other creator %+v", r)
	}

	// Without a manifest it isn't known to be ours either.
	err = os.Remove(filepath.Join(target, "manifest.json"))
	if err != nil {
		t.Fatal(err)
	}

	if r := installOnce(t, user, "v1.0.0"); !errors.Is(r.Err, errNotOurs) {
		t.Errorf("no manifest %+v", r)
	}

	linkUser, linkCommunity := msfs(t)

	err = os.Symlink(t.TempDir(), filepath.Join(linkCommunity, Name))
	if err != nil {
		t.Skipf("no symlinks here: %v", err)
	}

	if r := installOnce(t, linkUser, "v1.0.0"); !errors.Is(r.Err, errLinked) || !r.Foreign {
		t.Errorf("linked %+v", r)
	}
}

// An install that failed halfway, e.g. with MSFS holding the old files,
// leaves folders that the next one removes.
func TestInstallRemovesLeftovers(t *testing.T) {
	t.Parallel()

	user, community := msfs(t)
	leftover := filepath.Join(community, "."+Name+"-new-123-old")
	// Another copy's, at work: too young to be a leftover.
	young := filepath.Join(community, "."+Name+"-new-456")

	for _, dir := range []string{leftover, young} {
		err := os.MkdirAll(filepath.Join(dir, "html_ui"), 0o700)
		if err != nil {
			t.Fatal(err)
		}
	}

	old := time.Now().Add(-leftoverAge - time.Minute)

	err := os.Chtimes(leftover, old, old)
	if err != nil {
		t.Fatal(err)
	}

	if r := installOnce(t, user, "dev"); r.Err != nil || !r.Changed {
		t.Fatalf("install %+v", r)
	}

	_, err = os.Stat(leftover)
	if !errors.Is(err, os.ErrNotExist) {
		t.Errorf("leftover still there: %v", err)
	}

	_, err = os.Stat(young)
	if err != nil {
		t.Errorf("another copy's folder removed: %v", err)
	}

	if m, _ := readManifest(filepath.Join(community, Name)); m.PackageVersion != "0.0.0" {
		t.Errorf("dev version %q", m.PackageVersion)
	}
}

// A Community folder whose path holds pattern characters, as
// "D:\MSFS [2024]\Community" does, is cleaned up too.
func TestRemoveLeftoversBracketed(t *testing.T) {
	t.Parallel()

	community := filepath.Join(t.TempDir(), "MSFS [2024]", "Community")
	leftover := filepath.Join(community, "."+Name+"-new-123")
	other := filepath.Join(community, "other-package")

	for _, dir := range []string{leftover, other} {
		err := os.MkdirAll(dir, 0o700)
		if err != nil {
			t.Fatal(err)
		}
	}

	old := time.Now().Add(-leftoverAge - time.Minute)

	err := errors.Join(os.Chtimes(leftover, old, old), os.Chtimes(other, old, old))
	if err != nil {
		t.Fatal(err)
	}

	removeLeftovers(community)

	_, err = os.Stat(leftover)
	if !errors.Is(err, os.ErrNotExist) {
		t.Errorf("leftover still there: %v", err)
	}

	_, err = os.Stat(other)
	if err != nil {
		t.Errorf("another package removed: %v", err)
	}
}

func TestInstallWithoutMSFS(t *testing.T) {
	t.Parallel()

	noCfg := t.TempDir()

	noPath := t.TempDir()

	err := os.WriteFile(filepath.Join(noPath, userCfg), []byte("Version 75\r\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	relative := t.TempDir()

	err = os.WriteFile(filepath.Join(relative, userCfg),
		[]byte(`InstalledPackagesPath "Packages"`+"\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	noCommunity := t.TempDir()

	err = os.WriteFile(filepath.Join(noCommunity, userCfg),
		[]byte(`InstalledPackagesPath "`+filepath.Join(t.TempDir(), "gone")+`"`+"\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	results := installOf(
		[]string{noCfg, noPath, relative, noCommunity}, "v1.0.0", testToken, true, nil)
	if len(results) != 4 {
		t.Fatalf("results %+v", results)
	}

	for i, r := range results {
		if r.Err == nil || r.Changed {
			t.Errorf("%d: %+v", i, r)
		}
	}

	if !errors.Is(results[1].Err, errNoPackagesPath) {
		t.Errorf("no path: %v", results[1].Err)
	}

	// The line is there, its path isn't one.
	if !errors.Is(results[2].Err, errNotAbsolute) || errors.Is(results[2].Err, errNoPackagesPath) ||
		!strings.Contains(results[2].Err.Error(), `"Packages"`) {
		t.Errorf("relative: %v", results[2].Err)
	}

	if !errors.Is(results[3].Err, os.ErrNotExist) || results[3].Community == "" {
		t.Errorf("no community folder: %+v", results[3])
	}
}

// A UserCfg.opt that can't be read now isn't one without a Community
// folder: the plugin may well be there, and isn't told as missing.
func TestInstallSettingsHeld(t *testing.T) {
	t.Parallel()

	held := t.TempDir()
	cfg := filepath.Join(held, userCfg)
	testutil.WriteFile(t, cfg, "Version 66\n")

	letGo := testutil.Hold(t, cfg)
	defer letGo()

	results := installOf([]string{held, t.TempDir()}, "v1.0.0", testToken, true, nil)
	if results[0].Err == nil || results[0].Missing || results[1].Err == nil ||
		!results[1].Missing || Summarize(results).Missing {
		t.Errorf("results %+v", results)
	}
}

func TestFileTime(t *testing.T) {
	t.Parallel()

	// 2026-11-28 12:00:00 UTC as Windows shows it.
	if got := fileTime(time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC)); got != 134403408000000000 {
		t.Errorf("got %d", got)
	}
}

func TestPackageVersion(t *testing.T) {
	t.Parallel()

	for in, want := range map[string]string{
		"v0.1.0": "0.1.0", "v1.2.3-4-gdeadbee-dirty": "1.2.3", "2.0.0": "2.0.0", "dev": "0.0.0", "": "0.0.0",
	} {
		if got := packageVersion(in); got != want {
			t.Errorf("packageVersion(%q) = %q, want %q", in, got, want)
		}
	}
}

// Ours without its manifest, as an install cut off before writing it
// leaves, is installed again, not taken for another package.
func TestInstallWithoutManifest(t *testing.T) {
	t.Parallel()

	content, _, err := files()
	if err != nil {
		t.Fatal(err)
	}

	if _, ok := content["html_ui/Plugins/"+pluginsXML]; !ok {
		t.Fatalf("no %s among the package's files", pluginsXML)
	}

	user, community := msfs(t)
	target := filepath.Join(community, Name)

	if r := installOnce(t, user, "v1.0.0"); r.Err != nil || !r.Changed {
		t.Fatalf("install %+v", r)
	}

	err = os.Remove(filepath.Join(target, manifestName))
	if err != nil {
		t.Fatal(err)
	}

	if r := installOnce(t, user, "v1.0.0"); r.Err != nil || !r.Changed || r.Foreign {
		t.Errorf("without its manifest %+v", r)
	}

	_, err = readManifest(target)
	if err != nil {
		t.Errorf("manifest not back: %v", err)
	}

	// A newer copy's, cut off or still at work before its manifest, is
	// left alone by its stamp, the same files or not.
	if r := installOnce(t, user, "v1.1.0"); r.Err != nil || !r.Changed {
		t.Fatalf("install %+v", r)
	}

	err = os.Remove(filepath.Join(target, manifestName))
	if err != nil {
		t.Fatal(err)
	}

	for _, version := range []string{"v1.0.0", "v1.1.0-rc.1"} {
		r := installOnce(t, user, version)
		said := "(v1.1.0, without its manifest, this one's " + version + ")"

		if !errors.Is(r.Err, errNewer) || r.Changed || !r.Foreign ||
			!strings.Contains(r.Err.Error(), said) {
			t.Errorf("%s, newer without its manifest %+v", version, r)
		}
	}

	if r := installOnce(t, user, "v1.1.0"); r.Err != nil || !r.Changed || r.Foreign {
		t.Errorf("same version without its manifest %+v", r)
	}
}

// A package set aside is none MSFS loads, its manifest kept to put back.
func TestSetAside(t *testing.T) {
	t.Parallel()

	old := t.TempDir()

	err := os.WriteFile(filepath.Join(old, manifestName), []byte(`{"creator":"x"}`), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	man, err := setAside(old)
	if err != nil || string(man) != `{"creator":"x"}` {
		t.Errorf("manifest %q, %v", man, err)
	}

	_, err = os.Stat(filepath.Join(old, manifestName))
	if !errors.Is(err, os.ErrNotExist) {
		t.Errorf("manifest still there: %v", err)
	}

	man, err = setAside(t.TempDir())
	if err != nil || man != nil {
		t.Errorf("manifest from nowhere %q, %v", man, err)
	}
}

// A package whose manifest can't be taken away is put back, not left as a
// second package beside the new one.
func TestMoveAsideStuck(t *testing.T) {
	t.Parallel()

	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("needs a folder that can't be written to")
	}

	user, community := msfs(t)
	target := filepath.Join(community, Name)

	if r := installOnce(t, user, "v1.0.0"); r.Err != nil {
		t.Fatal(r.Err)
	}

	// Its manifest can't be removed from it.
	err := os.Chmod(target, 0o500) // a folder: read and list only
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.Chmod(target, 0o700) }) // a folder, as it was

	inst := installing{community: filepath.Dir(target), owners: nil}

	old, man, err := moveAside(inst, target, target+"-old")
	if err == nil || old != "" || man != nil {
		t.Errorf("moved aside: %q, %q, %v", old, man, err)
	}

	_, err = readManifest(target)
	if err != nil {
		t.Errorf("not back with its manifest: %v", err)
	}
}

var errFake = errors.New("fake")

// A new package that can't be moved into place leaves the old one where it
// was, with its manifest, and nothing beside it.
func TestReplaceRollsBack(t *testing.T) {
	t.Parallel()

	user, community := msfs(t)
	target := filepath.Join(community, Name)

	if r := installOnce(t, user, "v1.0.0"); r.Err != nil {
		t.Fatal(r.Err)
	}

	script := filepath.Join(target, "html_ui", "SkyDemonConnect", "route-plugin.js")

	err := os.WriteFile(script, []byte("old"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	man, err := os.ReadFile(filepath.Join(target, manifestName))
	if err != nil {
		t.Fatal(err)
	}

	content, _, err := files()
	if err != nil {
		t.Fatal(err)
	}

	failing := func(string, string) error { return errFake }

	err = replace(installing{community: community, owners: nil}, target, content, "v2.0.0", failing)
	if !errors.Is(err, errFake) || !strings.Contains(err.Error(), "install") {
		t.Errorf("replace: %v", err)
	}

	got, err := os.ReadFile(filepath.Join(target, manifestName))
	if err != nil || !bytes.Equal(got, man) {
		t.Errorf("manifest %q, %v", got, err)
	}

	got, err = os.ReadFile(script)
	if err != nil || string(got) != "old" {
		t.Errorf("old script %q, %v", got, err)
	}

	left, _ := filepath.Glob(filepath.Join(community, "."+Name+"-new-*"))
	if len(left) > 0 {
		t.Errorf("left beside it: %q", left)
	}
}

// putBack brings the old package back with its manifest.
func TestPutBack(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	old, target := filepath.Join(dir, "old"), filepath.Join(dir, "target")

	err := os.Mkdir(old, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	inst := installing{community: dir, owners: nil}

	putBack(inst, old, target, []byte(`{"creator":"SkyDemonConnect"}`))

	m, err := readManifest(target)
	if err != nil || m.Creator != creator {
		t.Errorf("manifest %+v, %v", m, err)
	}

	putBack(inst, "", target, nil) // nothing to put back: no panic, no change
}

// The package's two scripts, by their path in the embedded files: the
// route plugin of the G1000, the G3000 and the G3X Touch, and the EFB app.
const (
	routeScript = root + "/html_ui/SkyDemonConnect/route-plugin.js"
	efbScript   = root + "/html_ui/efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js"
)

// The package holds no tests of its scripts, which internal/plugin/jstest
// and the simulated flights' internal/plugin/simtest keep out of it.
func TestNoScriptTests(t *testing.T) {
	t.Parallel()

	content, _, err := files()
	if err != nil {
		t.Fatal(err)
	}

	for name := range content {
		if strings.HasSuffix(name, ".test.js") || strings.Contains(name, "jstest") ||
			strings.Contains(name, "simtest") {
			t.Errorf("test in the package: %s", name)
		}
	}
}

// The token is the one installed already, so that it stays the same across
// starts and updates, else a new one each time: not one of another's
// package of the name, or one that isn't a token.
func TestToken(t *testing.T) {
	t.Parallel()

	user, community := msfs(t)
	target := filepath.Join(community, Name)

	token := func(dirs ...string) (string, string) {
		t.Helper()

		got, from, err := Token(dirs, "", 0, nil)
		if err != nil || !tokenRE.MatchString(got) {
			t.Fatalf("token %q, %v", got, err)
		}

		return got, from
	}

	first, from1 := token(user)
	second, from2 := token(user)

	if first == second || from1 != "" || from2 != "" {
		t.Errorf("without a package: %q, then %q, from %q and %q", first, second, from1, from2)
	}

	r := installOf([]string{user}, "v1.0.0", first, true, nil)
	if r[0].Err != nil {
		t.Fatal(r[0].Err)
	}

	if got, from := token(t.TempDir(), user); got != first || from != target {
		t.Errorf("installed %q, got %q from %q", first, got, from)
	}

	// An update keeps it, with Token's.
	kept, _ := token(user)

	r = installOf([]string{user}, "v1.1.0", kept, true, nil)
	if r[0].Err != nil || !r[0].Changed || readStamp(target).Token != first {
		t.Errorf("updated %+v, stamp %+v", r[0], readStamp(target))
	}

	// Another token is another package, older, replaced as one.
	r = installOf([]string{user}, "v1.1.0", testToken, false, nil)
	if !r[0].Outdated {
		t.Errorf("another token: %+v", r[0])
	}

	for name, edit := range map[string]func(){
		"not a token": func() {
			testutil.WriteFile(t, filepath.Join(target, stampName), `{"version":"v1.1.0","token":"x"}`)
		},
		"an older SkyDemonConnect's": func() {
			testutil.WriteFile(t, filepath.Join(target, stampName), `{"version":"v1.0.0"}`)
		},
		"another's": func() {
			testutil.WriteFile(t, filepath.Join(target, stampName), `{"version":"v1.1.0","token":"`+testToken+`"}`)
			testutil.WriteFile(t, filepath.Join(target, manifestName), `{"creator":"Someone"}`)
		},
	} {
		edit()

		if got, from := token(user); got == first || got == testToken || from != "" {
			t.Errorf("%s: %q from %q", name, got, from)
		}
	}
}

// A package of ours whose token can't be read, read again, gives a new
// token with why: the plugin MSFS runs may hold the old one. A stamp that
// isn't JSON may be another copy's being written.
func TestTokenUnreadable(t *testing.T) {
	t.Parallel()

	user, community := msfs(t)
	target := filepath.Join(community, Name)

	if r := installOf([]string{user}, "v1.0.0", testToken, true, nil); r[0].Err != nil {
		t.Fatal(r[0].Err)
	}

	testutil.WriteFile(t, filepath.Join(target, stampName), `{"version":`)

	got, from, err := tokenOf([]string{user}, "", 2, 0, nil)
	if err == nil || !strings.Contains(err.Error(), stampName) || got == testToken ||
		!tokenRE.MatchString(got) || from != "" {
		t.Errorf("token %q from %q, %v", got, from, err)
	}

	// Another package holding one gives that one.
	other, _ := msfs(t)
	if r := installOf([]string{other}, "v1.0.0", testToken, true, nil); r[0].Err != nil {
		t.Fatal(r[0].Err)
	}

	got, _, err = tokenOf([]string{user, other}, "", 2, 0, nil)
	if err != nil || got != testToken {
		t.Errorf("with another package: %q, %v", got, err)
	}

	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		return // no file that can't be read
	}

	stamp := `{"version":"v1.0.0","token":"` + testToken + `"}`
	testutil.WriteFile(t, filepath.Join(target, stampName), stamp)

	err = os.Chmod(filepath.Join(target, stampName), 0)
	if err != nil {
		t.Fatal(err)
	}

	_, _, err = tokenOf([]string{user}, "", 2, 0, nil)
	if !errors.Is(err, fs.ErrPermission) {
		t.Errorf("denied: %v", err)
	}
}

// The token is copied to the app's own folder, made as needed, and taken
// from there while the package's can't be read, with why: not one that
// isn't a token, and not without a package, which gets a new one.
func TestTokenCopy(t *testing.T) {
	t.Parallel()

	user, community := msfs(t)
	target := filepath.Join(community, Name)
	copied := filepath.Join(t.TempDir(), "SkyDemonConnect", TokenCopyName)

	first, from, err := Token([]string{user}, copied, 0, nil)
	if err != nil || from != "" || copiedToken(copied) != first {
		t.Fatalf("without a package: %q from %q, copy %q, %v", first, from, copiedToken(copied),
			err)
	}

	if r := installOf([]string{user}, "v1.0.0", testToken, true, nil); r[0].Err != nil {
		t.Fatal(r[0].Err)
	}

	got, from, err := Token([]string{user}, copied, 0, nil)
	if err != nil || got != testToken || from != target || copiedToken(copied) != testToken {
		t.Errorf("installed: %q from %q, copy %q, %v", got, from, copiedToken(copied), err)
	}

	// The package's stamp can't be read: the copy's token, with why.
	testutil.WriteFile(t, filepath.Join(target, stampName), `{"version":`)

	got, from, err = tokenOf([]string{user}, copied, 2, 0, nil)
	if err == nil || !strings.Contains(err.Error(), stampName) || got != testToken ||
		from != copied {
		t.Errorf("unreadable: %q from %q, %v", got, from, err)
	}

	// A copy that holds no token: a new one, not copied, as no plugin
	// holds it until it is installed, see Upkeep.Copied.
	testutil.WriteFile(t, copied, "not a token\n")

	got, from, err = tokenOf([]string{user}, copied, 2, 0, nil)
	if err == nil || got == testToken || !tokenRE.MatchString(got) || from != "" ||
		copiedToken(copied) != "" {
		t.Errorf("without a copy: %q from %q, copy %q, %v", got, from, copiedToken(copied), err)
	}

	// No package at all: a new one, not the copy's.
	err = os.RemoveAll(target)
	if err != nil {
		t.Fatal(err)
	}

	kept := copiedToken(copied)

	got, from, err = Token([]string{user}, copied, 0, nil)
	if err != nil || got == kept || from != "" || copiedToken(copied) != got {
		t.Errorf("without a package: %q from %q, copy %q, %v", got, from, copiedToken(copied),
			err)
	}
}

// A copy run as administrator reads no token behind a link that others
// may have put there: it takes the copy's, at once, without reading the
// package, and asks again on the way only what is above the link.
func TestTokenBehindExposedLink(t *testing.T) {
	t.Parallel()

	user, community := msfs(t)
	if r := installOnce(t, user, "v1.0.0"); r.Err != nil {
		t.Fatal(r.Err)
	}

	copied := filepath.Join(t.TempDir(), TokenCopyName)
	testutil.WriteFile(t, copied, "0123456789abcdef0123456789abcdef\n")

	var asked []string

	owners := exposedLink(community, &asked)

	got, from, err := tokenOf([]string{user}, copied, 3, time.Hour, owners)
	if !errors.Is(err, ErrExposedLink) || got != "0123456789abcdef0123456789abcdef" ||
		from != copied {
		t.Errorf("behind the link: %q from %q, %v", got, from, err)
	}

	if slices.Contains(asked, community) {
		t.Errorf("asked of the Community folder through the link: %q", asked)
	}

	// Without one that others may move above it, the link is the user's:
	// the package's token.
	owners.Above = noOthers

	got, _, err = tokenOf([]string{user}, copied, 1, 0, owners)
	if err != nil || got != testToken {
		t.Errorf("a link of the user's: %q, %v", got, err)
	}
}

// A package counts as installed since a time by when it was written, in
// any of the folders: not another's, one not there, nor one behind a link
// that others may have put there, which isn't looked at.
func TestInstalledSince(t *testing.T) {
	t.Parallel()

	user, community := msfs(t)
	none, _ := msfs(t)
	before, after := time.Now().Add(-time.Minute), time.Now().Add(time.Minute)

	if InstalledSince([]string{user}, nil, before) {
		t.Error("installed without a package")
	}

	if r := installOnce(t, user, "v1.0.0"); r.Err != nil {
		t.Fatal(r.Err)
	}

	var asked []string

	for _, tc := range []struct {
		dirs   []string
		owners *Owners
		since  time.Time
		want   bool
	}{
		{[]string{none, user}, nil, before, true},
		{[]string{none, user}, nil, after, false},
		{[]string{none}, nil, before, false},
		{nil, nil, before, false},
		{[]string{user}, exposedLink(community, &asked), before, false},
	} {
		if got := InstalledSince(tc.dirs, tc.owners, tc.since); got != tc.want {
			t.Errorf("%+v: %v", tc, got)
		}
	}

	testutil.WriteFile(t, filepath.Join(community, Name, manifestName), `{"creator":"Someone"}`)

	if InstalledSince([]string{user}, nil, before) {
		t.Error("another's package counts")
	}
}

// A copy run as administrator changes nothing below the Community folder
// that is a link or another user's, and asks of nothing above it: the
// Community folder may well be a link, e.g. to another drive.
func TestInstallingCheck(t *testing.T) {
	t.Parallel()

	community := filepath.Join(t.TempDir(), "Community")
	pkg := filepath.Join(community, Name)
	deep := filepath.Join(pkg, "html_ui", "Plugins")

	for _, tc := range []struct {
		name              string
		dir               string
		linked, untrusted string
		want              error
	}{
		{"safe", deep, "", "", nil},
		{"the Community folder itself", community, community, community, nil},
		{"linked", deep, filepath.Join(pkg, "html_ui"), "", errUnsafeLink},
		{"another's", deep, "", pkg, errUntrusted},
		{"outside", filepath.Dir(community), "", "", errNotBelow},
	} {
		var asked []string

		inst := installing{community: community, owners: &Owners{
			Linked: func(p string) (bool, error) {
				asked = append(asked, p)

				return p == tc.linked, nil
			},
			Others: func(p string) ([]string, error) { return othersIf(p == tc.untrusted), nil },
			Above:  noOthers,
		}}

		err := inst.check(tc.dir)
		if !errors.Is(err, tc.want) || tc.want == nil && err != nil {
			t.Errorf("%s: %v, want %v", tc.name, err, tc.want)
		}

		for _, p := range asked {
			rel, err := filepath.Rel(community, p)
			if err != nil || !filepath.IsLocal(rel) {
				t.Errorf("%s: asked of %s, not below the Community folder", tc.name, p)
			}
		}
	}

	none := installing{community: community, owners: nil}

	err := none.check(filepath.Dir(community))
	if err != nil {
		t.Errorf("none to ask: %v", err)
	}
}

// An update a copy run as administrator refuses is told as refused, not
// as left for later: while MSFS runs, before it would be tried, and once
// tried. Summarize keeps the first; an update not refused has none.
func TestInstallRefusedAsAdmin(t *testing.T) {
	t.Parallel()

	refusing := &Owners{
		Linked: func(string) (bool, error) { return false, nil },
		Others: func(string) ([]string, error) { return othersIf(true), nil },
		Above:  noOthers,
	}

	for _, update := range []bool{false, true} {
		user, _ := msfs(t)

		if r := installOnce(t, user, "v1.0.0"); r.Err != nil {
			t.Fatal(r.Err)
		}

		r := installOf([]string{user}, "v1.1.0", testToken, update, refusing)
		st := Summarize(r)

		if len(r) != 1 || !errors.Is(r[0].Refused, errUntrusted) || r[0].Pending() ||
			r[0].Outdated == update || !errors.Is(st.Refused, errUntrusted) || st.Later ||
			readStamp(filepath.Join(r[0].Community, Name)).Version != "v1.0.0" {
			t.Errorf("update %v: %+v, %+v", update, r, st)
		}
	}

	user, _ := msfs(t)

	if r := installOnce(t, user, "v1.0.0"); r.Err != nil {
		t.Fatal(r.Err)
	}

	r := installOf([]string{user}, "v1.1.0", testToken, false, nil)
	if st := Summarize(r); st.Refused != nil || !st.Later {
		t.Errorf("not as administrator: %+v", st)
	}
}

// noOthers tells of no others who may change, or move, a folder.
func noOthers(string) ([]string, error) { return nil, nil }

// othersIf are others who may change a folder, if is: Authenticated
// Users; none else.
func othersIf(is bool) []string {
	if is {
		return []string{"S-1-5-11 (NT AUTHORITY\\Authenticated Users)"}
	}

	return nil
}

// Install, as administrator, refuses a link swapped in below the
// Community folder: nothing is written where it leads, and the package
// isn't installed.
func TestInstallRefusesLink(t *testing.T) {
	t.Parallel()

	user, community := msfs(t)

	owners := &Owners{
		Linked: func(p string) (bool, error) {
			return filepath.Base(p) == "html_ui", nil
		},
		Others: noOthers,
		Above:  noOthers,
	}

	r := installOf([]string{user}, "v1.0.0", testToken, true, owners)
	if len(r) != 1 || !errors.Is(r[0].Err, errUnsafeLink) || !r[0].Changed || r[0].Foreign {
		t.Fatalf("results %+v", r)
	}

	_, err := os.Lstat(filepath.Join(community, Name))
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("package installed anyway: %v", err)
	}

	// Trusting all, the same install goes ahead.
	owners.Linked = func(string) (bool, error) { return false, nil }

	r = installOf([]string{user}, "v1.0.0", testToken, true, owners)
	if len(r) != 1 || r[0].Err != nil || !r[0].Changed {
		t.Fatalf("trusting all: %+v", r)
	}
}

// A manifest or stamp far larger than one is, e.g. another user's in a
// shared Community folder, isn't read whole: the package isn't taken for
// ours by it.
func TestHugeManifest(t *testing.T) {
	t.Parallel()

	_, community := msfs(t)
	target := filepath.Join(community, Name)

	err := os.Mkdir(target, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	huge := `{"creator":"SkyDemonConnect","title":"` + strings.Repeat("x", maxSmallFile) + `"}`
	testutil.WriteFile(t, filepath.Join(target, manifestName), huge)
	testutil.WriteFile(t, filepath.Join(target, stampName), huge)

	_, err = readManifest(target)
	if !errors.Is(err, fileio.ErrTooBig) {
		t.Errorf("huge manifest read: %v", err)
	}

	if s := readStamp(target); s != (stamp{}) {
		t.Errorf("huge stamp read: %+v", s)
	}

	_, err = stampedToken(target)
	if !errors.Is(err, fileio.ErrTooBig) {
		t.Errorf("huge stamp's token: %v", err)
	}

	ours, err := isOurs(target)
	if ours || err != nil {
		t.Errorf("huge manifest taken for ours: %v, %v", ours, err)
	}
}

// A link planted on the way of a package's folder leads no folder
// elsewhere: each level is checked before the next is made in it.
func TestMkdirAllStopsAtLink(t *testing.T) {
	t.Parallel()

	community, elsewhere := t.TempDir(), t.TempDir()

	err := os.Symlink(elsewhere, filepath.Join(community, "html_ui"))
	if err != nil {
		t.Skip("no symlinks:", err)
	}

	inst := installing{community: community, owners: &Owners{
		Linked: func(p string) (bool, error) {
			info, err := os.Lstat(p)

			return err == nil && info.Mode()&fs.ModeSymlink != 0, err
		},
		Others: noOthers,
		Above:  noOthers,
	}}

	err = inst.mkdirAll(filepath.Join(community, "html_ui", "Plugins"))
	if !errors.Is(err, errUnsafeLink) {
		t.Errorf("through a link: %v", err)
	}

	_, err = os.Lstat(filepath.Join(elsewhere, "Plugins"))
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("folder made where the link leads: %v", err)
	}

	err = inst.mkdirAll(filepath.Join(community, "a", "b"))
	if err != nil {
		t.Errorf("no link: %v", err)
	}

	err = inst.mkdirAll(elsewhere)
	if !errors.Is(err, errNotBelow) {
		t.Errorf("outside: %v", err)
	}
}

// Replacing a package as administrator refuses another's package, a link
// swapped in for the old one moved aside, or for the new one before its
// manifest is written; each leaves the old package in place, loadable.
func TestInstallReplaceRefusesAsAdmin(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		// linked and untrusted tell of p, the n-th time target is asked
		// of, as the install goes.
		linked, untrusted func(p, target string, n int) bool
		want              error
	}{
		{
			"another's package",
			func(string, string, int) bool { return false },
			func(p, target string, _ int) bool { return p == target },
			errUntrusted,
		},
		{
			"the old one swapped",
			func(p, _ string, _ int) bool { return strings.HasSuffix(p, "-old") },
			func(string, string, int) bool { return false },
			errUnsafeLink,
		},
		{
			"the new one swapped",
			func(p, target string, n int) bool { return p == target && n == 2 },
			func(string, string, int) bool { return false },
			errUnsafeLink,
		},
	} {
		user, community := msfs(t)
		target := filepath.Join(community, Name)

		if r := installOnce(t, user, "v1.0.0"); r.Err != nil {
			t.Fatal(r.Err)
		}

		asked := 0
		owners := &Owners{
			Linked: func(p string) (bool, error) {
				if p == target {
					asked++
				}

				return tc.linked(p, target, asked), nil
			},
			Others: func(p string) ([]string, error) {
				return othersIf(tc.untrusted(p, target, asked)), nil
			},
			Above: noOthers,
		}

		r := installOf([]string{user}, "v1.1.0", testToken, true, owners)
		if len(r) != 1 || !errors.Is(r[0].Err, tc.want) {
			t.Errorf("%s: %+v", tc.name, r)

			continue
		}

		man, err := readManifest(target)
		if err != nil || man.Creator != creator || readStamp(target).Version != "v1.0.0" {
			t.Errorf("%s: old package %+v, %+v, %v", tc.name, man, readStamp(target), err)
		}
	}
}

// removePackage of a link swapped in for a package removes the link, not
// the manifest of the folder it leads to.
func TestRemovePackageLink(t *testing.T) {
	t.Parallel()

	dir, elsewhere := t.TempDir(), t.TempDir()
	testutil.WriteFile(t, filepath.Join(elsewhere, manifestName), "{}")

	link := filepath.Join(dir, "pkg")

	err := os.Symlink(elsewhere, link)
	if err != nil {
		t.Skip("no symlinks:", err)
	}

	removePackage(link)

	_, err = os.Stat(filepath.Join(elsewhere, manifestName))
	if err != nil {
		t.Errorf("manifest where the link led: %v", err)
	}

	_, err = os.Lstat(link)
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("link left: %v", err)
	}
}

// Install, as administrator, changes nothing in a Community folder that
// is a link, that others may replace, or below a folder others may move
// or that is a link: not even what an install before left. A package
// there that is current stays current, not refused.
func TestInstallChecksCommunityAsAdmin(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		// linked, untrusted and moved tell of the Community folder, c,
		// and the folders above it.
		linked, untrusted, moved func(p, c string) bool
		want                     error
	}{
		{
			"the Community folder a link",
			func(p, c string) bool { return p == c },
			func(string, string) bool { return false },
			func(string, string) bool { return false },
			errUnsafeLink,
		},
		{
			"others may replace its entries",
			func(string, string) bool { return false },
			func(p, c string) bool { return p == c },
			func(string, string) bool { return false },
			errUntrusted,
		},
		{
			"a folder above may be moved",
			func(string, string) bool { return false },
			func(string, string) bool { return false },
			func(p, c string) bool { return p == filepath.Dir(c) },
			errUntrusted,
		},
		{
			"a folder above a link",
			func(p, c string) bool { return p == filepath.Dir(filepath.Dir(c)) },
			func(string, string) bool { return false },
			func(string, string) bool { return false },
			errUnsafeLink,
		},
	} {
		user, community := msfs(t)
		leftover := filepath.Join(community, leftoverPrefix+"123")

		err := os.Mkdir(leftover, 0o700)
		if err == nil {
			old := time.Now().Add(-leftoverAge - time.Minute)
			err = os.Chtimes(leftover, old, old)
		}

		if err != nil {
			t.Fatal(err)
		}

		var above []string

		owners := &Owners{
			Linked: func(p string) (bool, error) { return tc.linked(p, community), nil },
			Others: func(p string) ([]string, error) { return othersIf(tc.untrusted(p, community)), nil },
			Above: func(p string) ([]string, error) {
				above = append(above, p)

				return othersIf(tc.moved(p, community)), nil
			},
		}

		r := installOf([]string{user}, "v1.0.0", testToken, true, owners)
		if len(r) != 1 || !errors.Is(r[0].Err, tc.want) || !errors.Is(r[0].Refused, tc.want) {
			t.Errorf("%s: %+v", tc.name, r)
		}

		entries, err := os.ReadDir(community)
		if err != nil || len(entries) != 1 || entries[0].Name() != filepath.Base(leftover) {
			t.Errorf("%s: the Community folder holds %v, %v", tc.name, entries, err)
		}

		for _, p := range above {
			rel, err := filepath.Rel(p, community)
			if err != nil || !filepath.IsLocal(rel) {
				t.Errorf("%s: asked who may move %s, not above the Community folder", tc.name, p)
			}
		}
	}

	// Installed before, it is current, which needs no change.
	user, community := msfs(t)

	if r := installOnce(t, user, "v1.0.0"); r.Err != nil {
		t.Fatal(r.Err)
	}

	owners := &Owners{
		Linked: func(string) (bool, error) { return false, nil },
		Others: func(p string) ([]string, error) { return othersIf(p == community), nil },
		Above:  noOthers,
	}

	r := installOf([]string{user}, "v1.0.0", testToken, true, owners)
	if len(r) != 1 || r[0].Err != nil || r[0].Refused != nil || r[0].Changed {
		t.Errorf("current: %+v", r)
	}
}

// A link in a package that leads out of the Community folder isn't
// followed to read it: e.g. a manifest another user linked to a named
// pipe of theirs.
func TestReadsStayInCommunity(t *testing.T) {
	t.Parallel()

	_, community := msfs(t)
	target := filepath.Join(community, Name)
	elsewhere := filepath.Join(t.TempDir(), manifestName)
	testutil.WriteFile(t, elsewhere, `{"creator":"SkyDemonConnect"}`)

	err := os.Mkdir(target, 0o700)
	if err == nil {
		err = os.Symlink(elsewhere, filepath.Join(target, manifestName))
	}

	if err != nil {
		t.Skip("no symlinks:", err)
	}

	err = os.Symlink(elsewhere, filepath.Join(target, stampName))
	if err != nil {
		t.Fatal(err)
	}

	man, err := readManifest(target)
	if err == nil {
		t.Errorf("manifest read through a link out of the Community folder: %+v", man)
	}

	_, err = stampedToken(target)
	if err == nil {
		t.Error("stamp read through a link out of the Community folder")
	}

	if ours, _ := isOurs(target); ours {
		t.Error("taken for ours by a manifest out of the Community folder")
	}
}

// Install, as administrator, refuses a Community folder that is a link,
// by holding it, whatever Linked says: nothing goes where it leads.
func TestInstallRefusesLinkedCommunity(t *testing.T) {
	t.Parallel()

	user, community := msfs(t)
	elsewhere := filepath.Join(t.TempDir(), "Community")

	err := os.Remove(community)
	if err == nil {
		err = os.Mkdir(elsewhere, 0o700)
	}

	if err != nil {
		t.Fatal(err)
	}

	err = os.Symlink(elsewhere, community)
	if err != nil {
		t.Skip("no symlinks:", err)
	}

	owners := &Owners{
		Linked: func(string) (bool, error) { return false, nil },
		Others: noOthers,
		Above:  noOthers,
	}

	r := installOf([]string{user}, "v1.0.0", testToken, true, owners)
	if len(r) != 1 || !errors.Is(r[0].Err, errUnsafeLink) ||
		!errors.Is(r[0].Refused, errUnsafeLink) {
		t.Errorf("results %+v", r)
	}

	entries, err := os.ReadDir(elsewhere)
	if err != nil || len(entries) != 0 {
		t.Errorf("where the link leads: %v, %v", entries, err)
	}

	// Not as administrator, the link is followed, as MSFS does.
	r = installOf([]string{user}, "v1.0.0", testToken, true, nil)
	if len(r) != 1 || r[0].Err != nil || !r[0].Changed {
		t.Errorf("not as administrator: %+v", r)
	}
}

// A folder that can't be checked, e.g. on a drive without access lists,
// is refused as one others may change, not tried again and again.
func TestInstallRefusesUnchecked(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name   string
		owners func(community string) *Owners
	}{
		{"who may replace the Community folder", func(c string) *Owners {
			return &Owners{
				Linked: func(string) (bool, error) { return false, nil },
				Others: func(p string) ([]string, error) {
					if p == c {
						return nil, errNoACL
					}

					return nil, nil
				},
				Above: noOthers,
			}
		}},
		{"who may move a folder above", func(c string) *Owners {
			return &Owners{
				Linked: func(string) (bool, error) { return false, nil },
				Others: noOthers,
				Above: func(p string) ([]string, error) {
					if p == filepath.Dir(c) {
						return nil, errNoACL
					}

					return nil, nil
				},
			}
		}},
		{"whether it is a link", func(c string) *Owners {
			return &Owners{
				Linked: func(p string) (bool, error) { return false, errIf(p == c, errNoACL) },
				Others: noOthers,
				Above:  noOthers,
			}
		}},
	} {
		user, community := msfs(t)

		r := installOf([]string{user}, "v1.0.0", testToken, true, tc.owners(community))
		if len(r) != 1 || !errors.Is(r[0].Refused, errUntrusted) || !errors.Is(r[0].Err, errNoACL) {
			t.Errorf("%s: %+v", tc.name, r)
		}

		if s := Summarize(r); s.Later || s.Refused == nil {
			t.Errorf("%s: %+v", tc.name, s)
		}
	}
}

// A link of the user's own on the way, e.g. Packages to another drive,
// whose target others may move what is in: a link they put below it is
// one not to look through, also the Community folder itself, and the
// refusal names the folder others may move.
func TestExposedWhereALinkLeads(t *testing.T) {
	t.Parallel()

	user, community := msfs(t)
	if r := installOnce(t, user, "v1.0.0"); r.Err != nil {
		t.Fatal(r.Err)
	}

	packages := filepath.Dir(community)
	drive := filepath.Dir(packages)
	owners := func(linked ...string) *Owners {
		return &Owners{
			Linked: func(p string) (bool, error) { return slices.Contains(linked, p), nil },
			Others: noOthers,
			Above:  func(p string) ([]string, error) { return othersIf(p == drive), nil },
		}
	}

	// The Community folder a link below where the user's link leads.
	_, _, err := tokenOf([]string{user}, "", 1, 0, owners(drive, community))
	if !errors.Is(err, ErrExposedLink) {
		t.Errorf("Community a link below: %v", err)
	}

	// Without a link below, the package's token.
	got, _, err := tokenOf([]string{user}, "", 1, 0, owners(drive))
	if err != nil || got != testToken {
		t.Errorf("no link below: %q, %v", got, err)
	}

	// A link below, on the way: refused, naming where the user's leads.
	r := installOf([]string{user}, "v1.0.0", testToken, true, owners(drive, packages))
	if len(r) != 1 || !errors.Is(r[0].Refused, ErrExposedLink) ||
		!strings.Contains(r[0].Refused.Error(), "where "+drive+" leads") {
		t.Errorf("a link below: %+v", r)
	}
}

// A Community folder that isn't there, e.g. on a drive unplugged, is no
// refusal: the token is a new one, quietly, and the install fails as it
// did, to be tried again.
func TestCommunityMissingAsAdmin(t *testing.T) {
	t.Parallel()

	user, community := msfs(t)

	err := os.RemoveAll(filepath.Dir(community))
	if err != nil {
		t.Fatal(err)
	}

	owners := &Owners{
		Linked: func(p string) (bool, error) {
			_, err := os.Lstat(p)

			return false, err
		},
		Others: noOthers,
		Above: func(p string) ([]string, error) {
			_, err := os.Stat(p)

			return nil, err
		},
	}

	got, from, err := tokenOf([]string{user}, "", 1, 0, owners)
	if err != nil || from != "" || !tokenRE.MatchString(got) {
		t.Errorf("token: %q from %q, %v", got, from, err)
	}

	r := installOf([]string{user}, "v1.0.0", testToken, true, owners)
	if len(r) != 1 || r[0].Err == nil || r[0].Refused != nil {
		t.Errorf("install: %+v", r)
	}
}

// exposedLink are Owners of a copy run as administrator for which the
// folder above community is a link, below one others may move, noting in
// asked what they are asked whether it is a link.
func exposedLink(community string, asked *[]string) *Owners {
	return &Owners{
		Linked: func(p string) (bool, error) {
			*asked = append(*asked, p)

			return p == filepath.Dir(community), nil
		},
		Others: noOthers,
		Above: func(p string) ([]string, error) {
			return othersIf(p == filepath.Dir(filepath.Dir(community))), nil
		},
	}
}

// errNoACL is a folder's on a drive without access lists.
var errNoACL = errors.New("no access list: everyone may change it")

// errIf is err if is, nil else.
func errIf(is bool, err error) error {
	if is {
		return err
	}

	return nil
}

// A copy run as administrator doesn't look through a link on the way to
// the Community folder that others may have put there, as they may move
// a folder above it: not even at a package there, which it would read as
// the administrator. One that only it and the administrators may change
// it looks through, as MSFS does, and leaves a current package alone.
func TestInstallBlindToExposedLinks(t *testing.T) {
	t.Parallel()

	user, community := msfs(t)

	if r := installOnce(t, user, "v1.0.0"); r.Err != nil {
		t.Fatal(r.Err)
	}

	elsewhere := filepath.Join(t.TempDir(), "Community")

	err := os.Rename(community, elsewhere)
	if err == nil {
		err = os.Symlink(elsewhere, community)
	}

	if err != nil {
		t.Skip("no symlinks:", err)
	}

	var asked []string

	owners := func(moved bool) *Owners {
		return &Owners{
			Linked: func(p string) (bool, error) {
				asked = append(asked, p)

				return false, nil
			},
			Others: func(p string) ([]string, error) {
				asked = append(asked, p)

				return nil, nil
			},
			Above: func(p string) ([]string, error) {
				return othersIf(moved && p == filepath.Dir(filepath.Dir(community))), nil
			},
		}
	}

	r := installOf([]string{user}, "v1.0.0", testToken, true, owners(false))
	if len(r) != 1 || r[0].Changed || r[0].Refused != nil {
		t.Errorf("a link of its own: %+v", r)
	}

	asked = nil

	r = installOf([]string{user}, "v1.0.0", testToken, true, owners(true))
	if len(r) != 1 || !errors.Is(r[0].Refused, errUntrusted) || !r[0].Changed {
		t.Errorf("a link others may have put there: %+v", r)
	}

	if slices.Contains(asked, community) {
		t.Errorf("asked of the Community folder through the link: %q", asked)
	}

	// A folder above that is a link, below one others may move: the
	// Community folder isn't asked of, nor are the folders below it.
	var linkAsked []string

	r = installOf([]string{user}, "v1.0.0", testToken, true, exposedLink(community, &linkAsked))
	if len(r) != 1 || !errors.Is(r[0].Refused, errUntrusted) || !r[0].Changed {
		t.Errorf("a link above: %+v", r)
	}

	if slices.Contains(linkAsked, community) {
		t.Errorf("asked of the Community folder below the link: %q", linkAsked)
	}
}

// A folder on the way made a link while still empty, after its check, is
// found once the next folder is in it: mkdirAll stops there.
func TestMkdirAllChecksAboveAgain(t *testing.T) {
	t.Parallel()

	community := t.TempDir()
	a := filepath.Join(community, "a")

	inst := installing{community: community, held: nil, owners: &Owners{
		// a turns out a link once b is in it, as a junction made of it
		// between its check and b's making would.
		Linked: func(p string) (bool, error) {
			_, err := os.Lstat(filepath.Join(a, "b"))

			return p == a && err == nil, nil
		},
		Others: noOthers,
		Above:  noOthers,
	}}

	err := inst.mkdirAll(filepath.Join(a, "b", "c"))
	if !errors.Is(err, errUnsafeLink) {
		t.Errorf("made through a folder become a link: %v", err)
	}

	_, err = os.Lstat(filepath.Join(a, "b", "c"))
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("went on below it: %v", err)
	}
}

// A Community folder swapped for a link after it was held, while empty,
// gets no package: its temporary folder, gone where the link leads, is
// found and removed.
func TestReplaceChecksCommunityAgain(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	community := filepath.Join(dir, "Community")
	elsewhere := filepath.Join(dir, "elsewhere")

	for _, d := range []string{community, elsewhere} {
		err := os.Mkdir(d, 0o700)
		if err != nil {
			t.Fatal(err)
		}
	}

	held, err := fileio.Hold(community)
	if err != nil {
		t.Fatal(err)
	}

	defer held.Release()

	err = os.Rename(community, filepath.Join(dir, "moved"))
	if err == nil {
		err = os.Symlink(elsewhere, community)
	}

	if err != nil {
		t.Skip("no swap:", err)
	}

	inst := installing{community: community, held: held, owners: &Owners{
		Linked: func(string) (bool, error) { return false, nil },
		Others: noOthers,
		Above:  noOthers,
	}}
	content, _, _ := files()

	err = replace(inst, filepath.Join(community, Name), content, "v1.0.0", os.Rename)
	if !errors.Is(err, errUnsafeLink) {
		t.Errorf("into a swapped Community folder: %v", err)
	}

	entries, err := os.ReadDir(elsewhere)
	if err != nil || len(entries) != 0 {
		t.Errorf("where the link leads: %v, %v", entries, err)
	}
}
