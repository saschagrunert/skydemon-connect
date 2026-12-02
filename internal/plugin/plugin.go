// Package plugin installs SkyDemonConnect's plugin, an MSFS package, into
// the Community folder of each MSFS 2024 installation, and keeps it at the
// version built into the exe.
//
// The package, package/html_ui, holds plain JavaScript that asks the route
// server for the route last saved in SkyDemon: SkyDemonConnect, a plugin
// for the G1000's MFD, the G3000's GTC and the G3X Touch, which loads it
// into the flight plan, see Plugins for its targets, and
// efb_ui/efb_apps/SkyDemonConnect, an EFB app, which sends it to other
// avionics, shows it as a pilot log and loads its fuel and payload. The two
// scripts are made of the fragments in src, see genscripts.
package plugin

//go:generate go run ./genscripts

import (
	"bufio"
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

// Name is the package's folder in the Community folder.
const Name = "skydemon-connect-plugin"

// creator marks the package as SkyDemonConnect's: one of another creator
// under the same name is left alone.
const creator = "SkyDemonConnect"

//go:embed all:package
var embedded embed.FS

const (
	root     = "package"
	dirMode  = 0o755
	fileMode = 0o644
	// minGameVersion is MSFS 2024's first release.
	minGameVersion = "1.0.0"
	userCfg        = "UserCfg.opt"
	// idPlaceholder in the package's files becomes ID when installed, so
	// that the plugin can tell SkyDemonConnect which one MSFS loaded.
	idPlaceholder = "@SKYDEMON_CONNECT_PLUGIN_ID@"
	idLen         = 16
	// tokenPlaceholder in the package's files becomes the token when
	// installed, see Token, by which the plugins tell that an answer is
	// this copy's, see routeserver.ProofHeader. Left in place, in a
	// package SkyDemonConnect didn't install, e.g. a linked one, the
	// plugins check nothing.
	tokenPlaceholder = "@SKYDEMON_CONNECT_TOKEN@" //nolint:gosec // a placeholder, no credential
)

var (
	errNoPackagesPath = errors.New("no InstalledPackagesPath in " + userCfg)
	errNotAbsolute    = errors.New("is not an absolute path")
	errNotOurs        = errors.New("is another package of the same name, not touching it")
	errLinked         = errors.New("is a link, e.g. to a copy in development, not touching it")
	errNewer          = errors.New("is a newer SkyDemonConnect's package, not touching it: " +
		"update this copy of SkyDemonConnect, or quit the newer one and delete the package " +
		"while MSFS is closed to go back to this version")

	// packagesPathRE finds InstalledPackagesPath "D:\MSFS 2024\Packages".
	packagesPathRE = regexp.MustCompile(`^\s*InstalledPackagesPath\s+"([^"]+)"`)
	// versionRE finds the numbers of a version such as v0.2.0 or
	// v0.2.0-3-gabcdef.
	versionRE = regexp.MustCompile(`^v?(\d+)\.(\d+)\.(\d+)`)
)

// Result is what Install did for one installation.
type Result struct {
	// Community is the Community folder, "" when it wasn't found.
	Community string
	Err       error
	// Changed is whether the package was installed or replaced, or, with
	// Err, failed to be.
	Changed bool
	// Outdated is whether an older package was left in place, as Install
	// was told not to replace it.
	Outdated bool
	// Foreign is whether the package found there isn't SkyDemonConnect's,
	// is a link, or another copy's of a newer version, and was left alone:
	// what MSFS runs isn't this copy's package.
	Foreign bool
}

// Install brings the package up to date in the Community folder named by
// the UserCfg.opt in each of userDirs, MSFS's user folders (where exe.xml
// is). version is SkyDemonConnect's, for the package's manifest, and token
// the one to install with it, see Token; "" installs none, and the
// plugins then check nothing. A package with another token is older.
//
// A missing package is always installed. An older one is only replaced
// with replace: MSFS indexes the packages when it starts, and files changed
// while it runs may load half old, half new. Without replace it is left
// alone and reported as Outdated. A newer one, see newerThan, is never
// replaced: reported as an error, and as Foreign, as MSFS runs another
// copy's package. The same files of an older version are older.
func Install(userDirs []string, version, token string, replace bool) []Result {
	out := make([]Result, 0, len(userDirs))

	// Hashed once for all of them: Install runs again on every retry.
	content, _, filesErr := files()
	content = withToken(content, token)

	for _, dir := range userDirs {
		community, err := communityFolder(dir)
		if err == nil {
			err = filesErr
		}

		if err != nil {
			out = append(out, Result{
				Community: "", Err: err, Changed: false, Outdated: false, Foreign: false,
			})

			continue
		}

		r := installInto(community, content, version, token, replace)
		r.Community = community
		out = append(out, r)
	}

	return out
}

// ID identifies the package's files: the plugin sends the ID of the one MSFS
// loaded.
func ID() string {
	_, id, err := files()
	if err != nil {
		return ""
	}

	return id
}

// tokenRE is a token as Token makes them.
var tokenRE = regexp.MustCompile(`^[0-9a-f]{32}$`)

// Token is the token to install with the package, see tokenPlaceholder,
// and the package it was kept from, "" for a new one: the token
// SkyDemonConnect's package holds already in the Community folder named
// by the UserCfg.opt in each of userDirs, the first found, so that it
// stays the same across starts and updates, else a new one, at random.
// The Community folder is in the user's profile, unless MSFS was told to
// keep its packages elsewhere: other Windows users can't read it there.
// copied is the file that keeps a copy of the token, see TokenCopyName,
// "" for none: Token writes the token it returns there.
//
// A package of ours, or one that may be, that can't be read is read again
// a few times, wait apart, e.g. TokenWait: should none hold a token then,
// err says why, with the token copied keeps, and copied as from, so that
// a package held for longer, e.g. by a virus scanner, doesn't make a new
// token, which a plugin MSFS runs now, with the old one, would refuse;
// without a copy, with a new token.
func Token(userDirs []string, copied string, wait time.Duration) (string, string, error) {
	return tokenOf(userDirs, copied, tokenTries, wait)
}

// TokenCopyName is the name of the file in SkyDemonConnect's own folder
// that keeps a copy of the token, see Token: programs that can read the
// package can read it there too.
const TokenCopyName = "plugin-token.txt" //nolint:gosec // a file's name, no credential

// tokenTries is how often Token reads the packages at most, TokenWait
// apart: a package may be held for a moment, e.g. by a virus scanner.
const (
	tokenTries = 3
	TokenWait  = 500 * time.Millisecond
)

// tokenOf is Token, reading the packages tries times at most, waiting
// wait in between.
func tokenOf(
	userDirs []string,
	copied string,
	tries int,
	wait time.Duration,
) (string, string, error) {
	token, from, err := packagesToken(userDirs, tries, wait)

	switch {
	case err == nil && token == "":
		token = newToken()
	case err != nil:
		err = fmt.Errorf("MSFS plugin's token: %w", err)

		token = copiedToken(copied)
		if token != "" {
			return token, copied, err
		}

		token = newToken()
	}

	keepCopy(copied, token)

	return token, from, err
}

// packagesToken is keptToken, read tries times at most, wait apart, while
// packages that may hold a token can't be read.
func packagesToken(userDirs []string, tries int, wait time.Duration) (string, string, error) {
	var err error

	for try := range tries {
		if try > 0 {
			time.Sleep(wait)
		}

		var token, from string

		token, from, err = keptToken(userDirs)
		if token != "" || err == nil {
			return token, from, nil
		}
	}

	return "", "", err
}

// maxCopy is more than the copy of a token holds.
const maxCopy = 256

// copiedToken is the token the file copied keeps, "" for none: no file,
// one that can't be read, or one that holds no token.
func copiedToken(copied string) string {
	if copied == "" {
		return ""
	}

	f, err := os.Open(copied)
	if err != nil {
		return ""
	}

	defer func() { _ = f.Close() }()

	b, err := fileio.ReadAtMost(f, maxCopy)
	token := strings.TrimSpace(string(b))

	if err != nil || !tokenRE.MatchString(token) {
		return ""
	}

	return token
}

// keepCopy writes token to the file copied, unless it keeps it already or
// is "". A copy that can't be written only leaves Token without it.
func keepCopy(copied, token string) {
	if copied == "" || copiedToken(copied) == token {
		return
	}

	_ = fileio.WriteMkdir(copied, []byte(token+"\n"))
}

// keptToken is the token of the first package of ours of userDirs that
// holds one, and that package's folder, "" for none, and should none hold
// one, why packages that may hold one couldn't be read.
func keptToken(userDirs []string) (string, string, error) {
	var errs []error

	for _, dir := range userDirs {
		token, target, err := tokenIn(dir)

		switch {
		case token != "":
			return token, target, nil
		case err != nil:
			errs = append(errs, err)
		}
	}

	return "", "", errors.Join(errs...)
}

// tokenIn is the token of SkyDemonConnect's package in the Community
// folder that the UserCfg.opt in dir names, "" for none, with the
// package's folder, or why it couldn't be read: see ourPackage and
// stampedToken.
func tokenIn(dir string) (string, string, error) {
	target, err := ourPackage(dir)
	if target == "" || err != nil {
		return "", "", err
	}

	token, err := stampedToken(target)
	if token == "" || err != nil {
		return "", "", err
	}

	return token, target, nil
}

// ourPackage is the folder of SkyDemonConnect's package in the Community
// folder that the UserCfg.opt in dir names, "" for none: not there, a
// link or another's; or why it couldn't be told.
func ourPackage(dir string) (string, error) {
	community, err := knownCommunity(dir)
	if community == "" || err != nil {
		return "", err
	}

	target := filepath.Join(community, Name)

	info, err := os.Lstat(target)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return "", nil
	case err != nil:
		return "", fmt.Errorf("package: %w", err)
	case !info.IsDir():
		return "", nil
	}

	ours, err := isOurs(target)
	if !ours || err != nil {
		return "", err
	}

	return target, nil
}

// isOurs reports whether the package in target is SkyDemonConnect's, by
// its manifest, else, without one or with one that isn't JSON, by its
// plugin list, as Install tells; or why its manifest couldn't be read.
func isOurs(target string) (bool, error) {
	man, err := readManifest(target)
	if err == nil {
		return man.Creator == creator, nil
	}

	_, unread := errors.AsType[*fs.PathError](err)
	if unread && !errors.Is(err, fs.ErrNotExist) {
		return false, fmt.Errorf("%s: %w", target, err)
	}

	return hasPlugins(target), nil
}

// knownCommunity is communityFolder, "" without UserCfg.opt or a packages
// folder it names, which Install tells of.
func knownCommunity(dir string) (string, error) {
	community, err := communityFolder(dir)
	if errors.Is(err, fs.ErrNotExist) || errors.Is(err, errNoPackagesPath) ||
		errors.Is(err, errNotAbsolute) {
		return "", nil
	}

	return community, err
}

// stampedToken is the token the stamp of the package in target says, ""
// for none: of an older SkyDemonConnect, without a token or a stamp, or
// one that isn't one; or why the stamp couldn't be read.
func stampedToken(target string) (string, error) {
	file := filepath.Join(target, stampName)

	b, err := os.ReadFile(file)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return "", nil
	case err != nil:
		return "", fmt.Errorf("stamp: %w", err)
	}

	var st stamp

	err = json.Unmarshal(b, &st)
	if err != nil {
		return "", fmt.Errorf("%s: %w", file, err)
	}

	if !tokenRE.MatchString(st.Token) {
		return "", nil
	}

	return st.Token, nil
}

// newToken is a new token, of 16 random bytes in hex.
func newToken() string {
	b := make([]byte, tokenBytes)
	_, _ = rand.Read(b) // never fails

	return hex.EncodeToString(b)
}

const tokenBytes = 16

// withToken is content with token in place of tokenPlaceholder, content
// itself for "" or another than Token makes.
func withToken(content map[string][]byte, token string) map[string][]byte {
	if !tokenRE.MatchString(token) {
		return content
	}

	out := make(map[string][]byte, len(content))
	for name, b := range content {
		out[name] = bytes.ReplaceAll(b, []byte(tokenPlaceholder), []byte(token))
	}

	return out
}

// communityFolder is the Community folder below the packages folder that
// the UserCfg.opt in dir names.
func communityFolder(dir string) (string, error) {
	f, err := os.Open(filepath.Join(dir, userCfg))
	if err != nil {
		return "", fmt.Errorf("MSFS's settings: %w", err)
	}

	defer func() { _ = f.Close() }()

	lines := bufio.NewScanner(f)
	for lines.Scan() {
		match := packagesPathRE.FindStringSubmatch(lines.Text())
		if match == nil {
			continue
		}

		// A folder below a user name such as Jürgen may be written in the
		// system's ANSI code page rather than UTF-8.
		packages := match[1]
		if !utf8.ValidString(packages) {
			packages = charset.DecodeANSI([]byte(packages))
		}

		community := filepath.Join(packages, "Community")
		if !filepath.IsAbs(community) {
			return "", fmt.Errorf("InstalledPackagesPath %q in %s %w",
				packages, dir, errNotAbsolute)
		}

		return community, nil
	}

	err = lines.Err()
	if err != nil {
		return "", fmt.Errorf("MSFS's settings: %w", err)
	}

	return "", fmt.Errorf("%w in %s", errNoPackagesPath, dir)
}

// files are the package's files, by their path in the package, with the
// placeholder replaced by their ID, a hash of the files as embedded.
func files() (map[string][]byte, string, error) {
	out := map[string][]byte{}

	err := fs.WalkDir(embedded, root, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}

		b, err := embedded.ReadFile(p)
		if err != nil {
			return fmt.Errorf("read %s: %w", p, err)
		}

		out[strings.TrimPrefix(p, root+"/")] = b

		return nil
	})
	if err != nil {
		return nil, "", fmt.Errorf("plugin files: %w", err)
	}

	names := slices.Sorted(maps.Keys(out))

	h := sha256.New()
	for _, name := range names {
		_, _ = fmt.Fprintf(h, "%s\x00%d\x00", name, len(out[name])) // a hash doesn't fail
		_, _ = h.Write(out[name])
	}

	id := hex.EncodeToString(h.Sum(nil))[:idLen]
	for name, b := range out {
		out[name] = bytes.ReplaceAll(b, []byte(idPlaceholder), []byte(id))
	}

	return out, id, nil
}

// installInto installs the package into community, unless the same files
// are there, a newer version of them, or, without update, any package of
// ours. A changed package is written next to the old one and then swapped
// in, so that MSFS never sees half of it. content is the package's files,
// as files returns them with token in them, stamped with version and token:
// see stamp.
func installInto(
	community string,
	content map[string][]byte,
	version, token string,
	update bool,
) Result {
	var r Result

	info, err := os.Stat(community)
	if err != nil {
		r.Err = fmt.Errorf("community folder: %w", err)

		return r
	}

	if !info.IsDir() {
		r.Err = fmt.Errorf("community folder %s: %w", community, errNotDir)

		return r
	}

	removeLeftovers(community)

	target := filepath.Join(community, Name)

	state, err := installed(target, content, version)

	switch {
	case err != nil:
		r.Err = err
		r.Foreign = foreign(err)
	case state == current:
	case state == older && !update:
		r.Outdated = true
	default:
		r.Changed, r.Err = true, replace(community, target, stamped(content, version, token),
			version, os.Rename)
	}

	return r
}

var errNotDir = errors.New("is not a folder")

// foreign reports whether err of installed is for a package left alone
// that isn't this copy's: see Result.Foreign.
func foreign(err error) bool {
	return errors.Is(err, errNotOurs) || errors.Is(err, errLinked) ||
		errors.Is(err, errNewer)
}

// leftoverAge is how old what an install left must be to be removed: a
// younger one may be another copy's at work, e.g. of another Windows user
// sharing the packages folder.
const leftoverAge = 10 * time.Minute

// leftoverPrefix starts the name of a package being installed, see
// replace.
const leftoverPrefix = "." + Name + "-new-"

// removeLeftovers removes what an install that failed halfway left in
// community, e.g. an old package whose files MSFS held open. The folder is
// listed rather than globbed: its path may hold pattern characters, as
// "D:\MSFS [2024]\Community" does.
func removeLeftovers(community string) {
	entries, _ := os.ReadDir(community)
	for _, entry := range entries {
		if !strings.HasPrefix(entry.Name(), leftoverPrefix) {
			continue
		}

		p := filepath.Join(community, entry.Name())
		info, err := os.Lstat(p)

		switch {
		case err != nil || time.Since(info.ModTime()) < leftoverAge:
		case info.Mode().Type() == fs.ModeDir:
			removePackage(p)
		default:
			// Not ours, e.g. a link planted under the name: only it goes,
			// what it points to stays.
			_ = os.Remove(p)
		}
	}
}

// removePackage removes the package in dir, its manifest first: should the
// rest fail, e.g. with MSFS holding a file, what is left is no package
// MSFS loads next to the installed one.
func removePackage(dir string) {
	_ = os.Remove(filepath.Join(dir, manifestName))
	_ = os.RemoveAll(dir)
}

// packageState is what a Community folder holds of the package.
type packageState int

const (
	missing packageState = iota
	older
	current
)

// installed reports whether target holds content, older files or nothing,
// content being SkyDemonConnect's version. A target that is not
// SkyDemonConnect's package, or holds a newer version of it, is an error.
func installed(target string, content map[string][]byte, version string) (packageState, error) {
	info, err := os.Lstat(target)
	if errors.Is(err, fs.ErrNotExist) {
		return missing, nil
	}

	if err != nil {
		return missing, fmt.Errorf("%s: %w", target, err)
	}

	// A junction, as tools that link packages into the Community folder
	// make, is irregular on Windows rather than a symlink.
	if info.Mode()&(fs.ModeSymlink|fs.ModeIrregular) != 0 {
		return missing, fmt.Errorf("%s %w", target, errLinked)
	}

	man, err := readManifest(target)

	switch {
	case err == nil && man.Creator == creator:
	case err != nil && hasPlugins(target):
		return withoutManifest(target, version)
	default:
		return missing, fmt.Errorf("%s %w", target, errNotOurs)
	}

	return byVersion(target, content, man.PackageVersion, version)
}

// withoutManifest reports whether target, SkyDemonConnect's package
// without its manifest, is older or a newer copy's: replace writes the
// manifest last, so that one cut off there, or still at work, left it.
// Not current even with the same files, as MSFS loads no package without
// a manifest.
func withoutManifest(target, version string) (packageState, error) {
	have := readStamp(target)
	if newerThan(have, "", version) > 0 {
		// The newer copy writes it again at its next start.
		return missing, fmt.Errorf("%s (%s, without its manifest, this one's %s) %w",
			target, have.Version, version, errNewer)
	}

	return older, nil
}

// byVersion reports whether target, SkyDemonConnect's package whose
// manifest says manVersion, holds content, of version, or older files:
// see installed and newerThan.
func byVersion(
	target string,
	content map[string][]byte,
	manVersion, version string,
) (packageState, error) {
	have := readStamp(target)
	cmp := newerThan(have, manVersion, version)
	same := holds(target, content)

	switch {
	case same && cmp >= 0:
		return current, nil
	case cmp > 0:
		// E.g. of a newer copy of SkyDemonConnect sharing the packages
		// folder, which would replace it again at its start.
		return missing, fmt.Errorf("%s (%s, this one's %s) %w",
			target, saidVersion(have, manVersion), version, errNewer)
	default:
		// Older, the same files with an older version, as of one that
		// changed nothing in them, or other files of the same version,
		// e.g. damaged ones.
		return older, nil
	}
}

// saidVersion is the version a package says: its stamp's, else its
// manifest's.
func saidVersion(have stamp, manVersion string) string {
	if have.Version != "" {
		return have.Version
	}

	return manVersion
}

// holds reports whether the package in dir holds content, and its
// layout.json, without which MSFS loads none of its files.
func holds(dir string, content map[string][]byte) bool {
	_, err := os.Stat(filepath.Join(dir, "layout.json"))
	if err != nil {
		return false
	}

	for name, want := range content {
		got, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(name)))
		if err != nil || !bytes.Equal(got, want) {
			return false
		}
	}

	return true
}

// replace swaps the package at target for one with content, putting the
// old one back should that fail. rename moves the new one into place:
// os.Rename, or a fake in tests.
func replace(
	community, target string,
	content map[string][]byte,
	version string,
	rename func(string, string) error,
) error {
	tmp, err := os.MkdirTemp(community, leftoverPrefix)
	if err != nil {
		return fmt.Errorf("install: %w", err)
	}

	defer removePackage(tmp)

	// Only the package under its name ever has a manifest, which makes it
	// one MSFS loads: what an install cut off at any point leaves beside
	// it never is.
	man, err := write(tmp, content, version)
	if err != nil {
		return err
	}

	old, oldMan, err := moveAside(target, tmp+"-old")
	if err != nil {
		return err
	}

	err = rename(tmp, target)
	if err == nil {
		err = os.WriteFile(filepath.Join(target, manifestName), man, fileMode)
		if err != nil {
			// The new one goes back to tmp, which is removed, to make
			// room for the old one.
			_ = os.Rename(target, tmp)
		}
	}

	if err != nil {
		putBack(old, target, oldMan)

		return fmt.Errorf("install %s: %w", target, err)
	}

	if old != "" {
		removePackage(old)
	}

	return nil
}

// putBack moves the package at old, if any, back to target, with its
// manifest; or else there is no package at all, rather than one beside
// the next install.
func putBack(old, target string, man []byte) {
	if old != "" && os.Rename(old, target) == nil && man != nil {
		_ = os.WriteFile(filepath.Join(target, manifestName), man, fileMode)
	}
}

// moveAside moves the package at target, if any, to old: a folder can't be
// renamed over another. It returns old, "" without a package, and the
// manifest that setAside took.
func moveAside(target, old string) (string, []byte, error) {
	_, err := os.Lstat(target)
	if err != nil {
		return "", nil, nil //nolint:nilerr // nothing there to move
	}

	err = os.Rename(target, old)
	if err != nil {
		return "", nil, fmt.Errorf("replace %s (is MSFS running?): %w", target, err)
	}

	man, err := setAside(old)
	if err != nil {
		// Still a package: back where it was, or there would be two.
		_ = os.Rename(old, target)

		return "", nil, fmt.Errorf("replace %s (is MSFS running?): %w", target, err)
	}

	return old, man, nil
}

// setAside makes the package moved to old no package MSFS loads, and
// returns its manifest, to put it back. Renamed, it keeps its time:
// another copy would take it for a leftover while it may still go back.
func setAside(old string) ([]byte, error) {
	now := time.Now()
	_ = os.Chtimes(old, now, now)

	file := filepath.Join(old, manifestName)

	man, err := os.ReadFile(file)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}

	if err == nil {
		err = os.Remove(file)
	}

	if err != nil {
		return nil, fmt.Errorf("set aside: %w", err)
	}

	return man, nil
}

// manifest is MSFS's manifest.json of a package, in MSFS's names.
type manifest struct {
	Dependencies       []string `json:"dependencies"`
	ContentType        string   `json:"content_type"`
	Title              string   `json:"title"`
	Manufacturer       string   `json:"manufacturer"`
	Creator            string   `json:"creator"`
	PackageVersion     string   `json:"package_version"`
	MinimumGameVersion string   `json:"minimum_game_version"`
	TotalPackageSize   string   `json:"total_package_size"`
}

// manifestName is the manifest's file name, pluginsXML that of the list of
// the package's plugins, in package/html_ui/Plugins.
const (
	manifestName = "manifest.json"
	pluginsXML   = "skydemon-connect.xml"
)

// hasPlugins reports whether dir holds SkyDemonConnect's plugin list, as
// only its package does.
func hasPlugins(dir string) bool {
	info, err := os.Lstat(filepath.Join(dir, "html_ui", "Plugins", pluginsXML))

	return err == nil && info.Mode().IsRegular()
}

func readManifest(dir string) (manifest, error) {
	var man manifest

	b, err := os.ReadFile(filepath.Join(dir, manifestName))
	if err != nil {
		return man, fmt.Errorf("manifest: %w", err)
	}

	err = json.Unmarshal(b, &man)
	if err != nil {
		return man, fmt.Errorf("manifest: %w", err)
	}

	return man, nil
}

// layoutEntry is one file in MSFS's layout.json, which lists every file of
// a package but itself and the manifest.
type layoutEntry struct {
	Path string `json:"path"`
	Size int    `json:"size"`
	// Date is a Windows FILETIME: 100 ns since 1601.
	Date int64 `json:"date"`
}

// fileTimeEpoch is 1601-01-01 in Unix seconds.
const (
	fileTimeEpoch  = -11644473600
	nsPerTick      = 100
	ticksPerSecond = 1e7
)

func fileTime(t time.Time) int64 {
	return (t.Unix()-fileTimeEpoch)*ticksPerSecond + int64(t.Nanosecond())/nsPerTick
}

// write writes the package with content into dir, but for its manifest,
// which it returns.
func write(dir string, content map[string][]byte, version string) ([]byte, error) {
	now := fileTime(time.Now())
	layout := struct {
		Content []layoutEntry `json:"content"`
	}{Content: make([]layoutEntry, 0, len(content))}
	total := 0

	for name, b := range content {
		p := filepath.Join(dir, filepath.FromSlash(name))

		err := os.MkdirAll(filepath.Dir(p), dirMode)
		if err != nil {
			return nil, fmt.Errorf("install: %w", err)
		}

		err = os.WriteFile(p, b, fileMode)
		if err != nil {
			return nil, fmt.Errorf("install: %w", err)
		}

		layout.Content = append(layout.Content,
			layoutEntry{Path: path.Clean(name), Size: len(b), Date: now})
		total += len(b)
	}

	slices.SortFunc(layout.Content, func(a, b layoutEntry) int {
		return strings.Compare(a.Path, b.Path)
	})

	man := manifest{
		Dependencies:       []string{},
		ContentType:        "MISC",
		Title:              "SkyDemonConnect: SkyDemon routes in the avionics",
		Manufacturer:       "",
		Creator:            creator,
		PackageVersion:     packageVersion(version),
		MinimumGameVersion: minGameVersion,
		TotalPackageSize:   fmt.Sprintf("%020d", total),
	}

	b, err := json.MarshalIndent(layout, "", "  ")
	if err == nil {
		err = os.WriteFile(filepath.Join(dir, "layout.json"), append(b, '\n'), fileMode)
	}

	if err != nil {
		return nil, fmt.Errorf("install: %w", err)
	}

	b, err = json.MarshalIndent(man, "", "  ")
	if err != nil {
		return nil, fmt.Errorf("install: %w", err)
	}

	return append(b, '\n'), nil
}

// packageVersion is version as MSFS wants it, three numbers: v0.2.0 is
// 0.2.0, a development build 0.0.0.
func packageVersion(version string) string {
	m := versionRE.FindStringSubmatch(version)
	if m == nil {
		return devVersion
	}

	return m[1] + "." + m[2] + "." + m[3]
}

// devVersion is the package version of a development build.
const devVersion = "0.0.0"
