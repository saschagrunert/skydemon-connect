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

//go:embed package
var embedded embed.FS

const (
	root    = "package"
	dirMode = 0o755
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
	errUnsafeLink = errors.New("is a link, e.g. a junction, which SkyDemonConnect run as " +
		"administrator doesn't follow")
	errUntrusted = errors.New("may be replaced by others than Administrators, SYSTEM and " +
		"this user, so SkyDemonConnect run as administrator doesn't write into it")
	errNotBelow = errors.New("is not in the Community folder")

	// ErrExposedLink is a Community folder a copy run as administrator
	// doesn't even look in, see Result.Refused: on the way to it is a
	// link that others may have put there, as they may move a folder
	// above it, or what is in it.
	ErrExposedLink = errors.New("is behind a link that others may have put there, which " +
		"SkyDemonConnect run as administrator doesn't look through")

	// packagesPathRE finds InstalledPackagesPath "D:\MSFS 2024\Packages".
	packagesPathRE = regexp.MustCompile(`^\s*InstalledPackagesPath\s+"([^"]+)"`)
	// versionRE finds the numbers of a version such as v0.2.0 or
	// v0.2.0-3-gabcdef.
	versionRE = regexp.MustCompile(`^v?(\d+)\.(\d+)\.(\d+)`)
)

// Result is what installAs did for one installation.
type Result struct {
	// Community is the Community folder, "" when it wasn't found.
	Community string
	Err       error
	// Changed is whether the package was installed or replaced, or, with
	// Err, failed to be.
	Changed bool
	// Outdated is whether an older package was left in place, as installAs
	// was told not to replace it.
	Outdated bool
	// Foreign is whether the package found there isn't SkyDemonConnect's,
	// is a link, or another copy's of a newer version, and was left alone:
	// what MSFS runs isn't this copy's package.
	Foreign bool
	// Refused is why a copy run as administrator didn't install or
	// update the package, or, left Outdated, wouldn't once MSFS is
	// closed, nil if it did or would: a folder on the way is a link, or
	// others may replace it, or it can't be told, see Owners. Trying
	// again doesn't change it; a copy run without administrator rights
	// installs it.
	Refused error
	// Missing is whether there is none of the plugin there after Err:
	// MSFS's settings name no Community folder, or a first install in it
	// failed, so that MSFS runs no plugin, not even an older one. Not of
	// one refused, nor where the settings can't be read: the plugin may
	// well be there.
	Missing bool
}

// Owners tells of a path whether it is a link, e.g. a junction, and who
// else but the administrators, SYSTEM or this user may replace it, or
// what is in it, by its owner or its access list, none for none, as
// fileio.IsLink and win.OthersWhoCanReplace do; Above, of a folder
// above the Community folder, who may move it, or what is in it, as
// win.OthersWhoCanMove does.
type Owners struct {
	Linked func(path string) (bool, error)
	Others func(path string) ([]string, error)
	Above  func(path string) ([]string, error)
}

// thisCopy is the SkyDemonConnect that installs its package: its version,
// the token to install with it, and the version whose update failed, whose
// package it replaces though newer, "" for none, see Upkeep.Failed.
type thisCopy struct {
	version, token, failed string
}

// installAs brings the package of own up to date in the Community folder
// named by the UserCfg.opt in each of userDirs, MSFS's user folders (where
// exe.xml is). Its version goes into the package's manifest, and its token
// is installed with it, see Token; "" installs none, and the plugins then
// check nothing. A package with another token is older.
//
// owners, unless nil, is asked before each change in the Community
// folder, for a copy run as administrator: other users of the PC may
// change a Community folder they share, e.g. one directly under D:\,
// and a junction swapped in there would lead the install anywhere. No
// folder below the Community folder on the way to what is changed may
// then be a link, nor one that others may replace, or what is in it, by
// its owner or its access list, e.g. one that inherits "Authenticated
// Users: Modify". Nor may the Community folder itself, which is held
// open meanwhile, see fileio.HoldDir, nor may a folder above it be a
// link, or one others may move, see Owners.Above: nothing is changed in
// it then, not even what an install before left.
//
// A missing package is always installed. An older one is only replaced
// with replace: MSFS indexes the packages when it starts, and files changed
// while it runs may load half old, half new. Without replace it is left
// alone and reported as Outdated. A newer one, see newerThan, is never
// replaced: reported as an error, and as Foreign, as MSFS runs another
// copy's package. The same files of an older version are older.
func installAs(own thisCopy, userDirs []string, replace bool, owners *Owners) []Result {
	out := make([]Result, 0, len(userDirs))

	// Hashed once for all of them: it runs again on every retry.
	content, _, filesErr := files()
	content = withToken(content, own.token)

	for _, dir := range userDirs {
		community, err := communityFolder(dir)
		missing := noCommunity(err)

		if err == nil {
			err = filesErr
		}

		if err != nil {
			out = append(out, Result{
				Community: "", Err: err, Changed: false, Outdated: false, Foreign: false,
				Refused: nil, Missing: missing,
			})

			continue
		}

		r := installInto(community, content, own, replace, owners)
		r.Community = community
		r.Missing = r.Err != nil && r.Refused == nil && noneIn(community)
		out = append(out, r)
	}

	return out
}

// noneIn reports whether community, or it, isn't there, so that it holds no
// package of the plugin's name.
func noneIn(community string) bool {
	_, err := os.Lstat(filepath.Join(community, Name))

	return errors.Is(err, fs.ErrNotExist)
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

// EFBApp is the folder of the EFB app's files as built into the exe, its
// script SkyDemonConnect.js and its icon icon.svg, for the page's window in
// the PC's browser, see efbwindow: without an ID or a token, which only the
// installed ones have.
func EFBApp() (fs.FS, error) {
	app, err := fs.Sub(embedded, root+"/html_ui/efb_ui/efb_apps/SkyDemonConnect")
	if err != nil {
		return nil, fmt.Errorf("the EFB app's files: %w", err)
	}

	return app, nil
}

// noCommunity reports whether err, of communityFolder, is of settings
// that name no Community folder, rather than of ones that can't be read.
func noCommunity(err error) bool {
	return errors.Is(err, fs.ErrNotExist) || errors.Is(err, errNoPackagesPath) ||
		errors.Is(err, errNotAbsolute)
}

// cfgAgain is how long after a UserCfg.opt without its path it is read
// again, see communityFolder.
const cfgAgain = 300 * time.Millisecond

// communityFolder is the Community folder below the packages folder that
// the UserCfg.opt in dir names. One another program has open is tried
// again for about a second, see fileio.Open, and one that names
// none once more: MSFS, which may have started SkyDemonConnect just now,
// may be writing it.
func communityFolder(dir string) (string, error) {
	community, err := readCommunity(dir)
	if errors.Is(err, errNoPackagesPath) {
		time.Sleep(cfgAgain)

		community, err = readCommunity(dir)
	}

	return community, err
}

// readCommunity is communityFolder, without reading it once more.
func readCommunity(dir string) (string, error) {
	f, err := fileio.Open(filepath.Join(dir, userCfg))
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

// installing is the Community folder an install changes, and whom to ask
// before each change, see installAs; held, unless nil, the Community folder
// held open, see hold.
type installing struct {
	community string
	owners    *Owners
	held      *fileio.Held
}

// installInto installs the package into community, unless the same files
// are there, a newer version of them, or, without update, any package of
// ours. A changed package is written next to the old one and then swapped
// in, so that MSFS never sees half of it. content is the package's files,
// as files returns them with own's token in them, stamped with its version
// and token: see stamp.
func installInto(
	community string,
	content map[string][]byte,
	own thisCopy,
	update bool,
	owners *Owners,
) Result {
	var r Result

	inst := installing{community: community, owners: owners, held: nil}

	var (
		unsafe error
		blind  bool
	)

	// Asked first, as a copy run as administrator looks at nothing through
	// a link others may have put there, not even whether it is a folder,
	// nor whether the package is current: that is refused each time.
	if owners != nil {
		inst.held, blind, unsafe = inst.hold()
		if inst.held != nil {
			defer inst.held.Release()
		}
	}

	if blind {
		err := fmt.Errorf("community folder %s %w: %w", community, ErrExposedLink, unsafe)
		r.Changed, r.Err, r.Refused = true, err, err

		return r
	}

	info, err := os.Stat(community)
	if err != nil {
		r.Err = fmt.Errorf("community folder: %w", err)

		return r
	}

	if !info.IsDir() {
		r.Err = fmt.Errorf("community folder %s: %w", community, fileio.ErrNotDir)

		return r
	}

	if unsafe == nil {
		removeLeftovers(community)
	}

	return inst.bringUp(content, own, update, unsafe)
}

// bringUp is installInto's in inst's Community folder, held, with why
// it isn't safe to change, unsafe, nil if it is: what it holds of the
// package is changed only if it is.
func (inst installing) bringUp(
	content map[string][]byte,
	own thisCopy,
	update bool,
	unsafe error,
) Result {
	var r Result

	target := filepath.Join(inst.community, Name)

	state, err := installed(target, content, own)

	switch {
	case err != nil:
		r.Err = err
		r.Foreign = foreign(err)
	case state == current:
	case state == older && !update:
		// Told now, while MSFS runs, which the update waits for.
		if unsafe == nil {
			unsafe = inst.check(target)
		}

		r.Outdated, r.Refused = true, refused(unsafe)
	default:
		r.Changed, r.Err = true, unsafe
		if unsafe == nil {
			r.Err = replace(inst, target, stamped(content, own.version, own.token), own.version,
				fileio.Rename)
		}

		r.Refused = refused(r.Err)
	}

	return r
}

// refused is err, of a change, if it is a refusal of a copy run as
// administrator, see Result.Refused, also one of a folder it can't
// check, see checkWith, and ErrExposedLink, which is one of a link;
// nil else.
func refused(err error) error {
	if errors.Is(err, errUnsafeLink) || errors.Is(err, errUntrusted) {
		return err
	}

	return nil
}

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
	root, err := os.OpenRoot(community)
	if err != nil {
		return
	}

	defer func() { _ = root.Close() }()

	entries, _ := os.ReadDir(community)
	for _, entry := range entries {
		if !strings.HasPrefix(entry.Name(), leftoverPrefix) {
			continue
		}

		info, err := root.Lstat(entry.Name())
		if err != nil || time.Since(info.ModTime()) < leftoverAge {
			continue
		}

		// A link planted under the name, not ours, goes itself, what it
		// points to stays: see removeIn.
		removeIn(root, entry.Name())
	}
}

// removePackage removes the package in dir, a folder in the Community
// folder, see removeIn.
func removePackage(dir string) {
	root, err := os.OpenRoot(filepath.Dir(dir))
	if err != nil {
		return
	}

	defer func() { _ = root.Close() }()

	removeIn(root, filepath.Base(dir))
}

// removeIn removes the package of name in root, the Community folder,
// its manifest first: should the rest fail, e.g. with MSFS holding a
// file, what is left is no package MSFS loads next to the installed one.
// The folder is held while its manifest goes, see fileio.HoldDir, so that
// it isn't swapped for a link meanwhile, e.g. to another package. What
// isn't a folder, e.g. a junction another user put there, is removed
// itself, not what it leads to; through root, nothing outside the
// Community folder is.
func removeIn(root *os.Root, name string) {
	release, err := fileio.HoldDir(filepath.Join(root.Name(), name))

	switch {
	case errors.Is(err, fileio.ErrNotDir):
		_ = root.Remove(name)

		return
	case err == nil:
		_ = root.Remove(filepath.Join(name, manifestName))

		release()
	}

	_ = root.RemoveAll(name)
}

// packageState is what a Community folder holds of the package.
type packageState int

const (
	missing packageState = iota
	older
	current
)

// installed reports whether target holds content, older files or nothing,
// content being own's. A target that is not SkyDemonConnect's package, or
// holds a newer version of it, is an error.
func installed(target string, content map[string][]byte, own thisCopy) (packageState, error) {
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
		return withoutManifest(target, own)
	default:
		return missing, fmt.Errorf("%s %w", target, errNotOurs)
	}

	return byVersion(target, content, man.PackageVersion, own)
}

// withoutManifest reports whether target, SkyDemonConnect's package
// without its manifest, is older or a newer copy's: replace writes the
// manifest last, so that one cut off there, or still at work, left it.
// Not current even with the same files, as MSFS loads no package without
// a manifest.
func withoutManifest(target string, own thisCopy) (packageState, error) {
	have := readStamp(target)
	if newerThan(have, "", own) > 0 {
		// The newer copy writes it again at its next start.
		return missing, fmt.Errorf("%s (%s, without its manifest, this one's %s) %w",
			target, have.Version, own.version, errNewer)
	}

	return older, nil
}

// byVersion reports whether target, SkyDemonConnect's package whose
// manifest says manVersion, holds content, own's, or older files:
// see installed and newerThan.
func byVersion(
	target string,
	content map[string][]byte,
	manVersion string,
	own thisCopy,
) (packageState, error) {
	have := readStamp(target)
	cmp := newerThan(have, manVersion, own)
	same := holds(target, content)

	switch {
	case same && cmp >= 0:
		return current, nil
	case cmp > 0:
		// E.g. of a newer copy of SkyDemonConnect sharing the packages
		// folder, which would replace it again at its start.
		return missing, fmt.Errorf("%s (%s, this one's %s) %w",
			target, saidVersion(have, manVersion), own.version, errNewer)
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
	same, err := inParent(dir, func(root *os.Root, base string) (bool, error) {
		_, err := root.Stat(filepath.Join(base, "layout.json"))
		if err != nil {
			return false, err
		}

		for name, want := range content {
			got, err := readFrom(root, dir, filepath.FromSlash(name), int64(len(want)))
			if err != nil || !bytes.Equal(got, want) {
				return false, err
			}
		}

		return true, nil
	})

	return err == nil && same
}

// readIn reads the file of name in dir, a package's folder in the
// Community folder, at most n bytes of it, see readFrom.
func readIn(dir, name string, n int64) ([]byte, error) {
	return inParent(dir, func(root *os.Root, _ string) ([]byte, error) {
		return readFrom(root, dir, name, n)
	})
}

// inParent calls use with the folder above dir, a package's folder in the
// Community folder, opened as a root, see readFrom, and dir's name in it,
// and closes it once use returns: what use returns, or why the folder
// can't be opened.
//
//nolint:ireturn // T is the caller's own, not an interface of this package's
func inParent[T any](dir string, use func(root *os.Root, base string) (T, error)) (T, error) {
	root, err := os.OpenRoot(filepath.Dir(dir))
	if err != nil {
		var none T

		return none, err
	}

	defer func() { _ = root.Close() }()

	return use(root, filepath.Base(dir))
}

// readFrom reads the file of name in dir, a package's folder in root,
// its Community folder, at most n bytes of it. Through root, no link,
// e.g. a junction another user of the PC put in a Community folder they
// share, leads the read out of it: e.g. to a named pipe of theirs,
// which would hold the read up, or a share, which would send them the
// user's sign-in. Each error names the file: os's *fs.PathError, or
// fileio.ErrTooBig.
func readFrom(root *os.Root, dir, name string, n int64) ([]byte, error) {
	f, err := fileio.OpenIn(root, filepath.Join(filepath.Base(dir), name))
	if err != nil {
		return nil, err
	}

	defer func() { _ = f.Close() }()

	b, err := fileio.ReadAtMost(f, n)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", filepath.Join(dir, name), err)
	}

	return b, nil
}

// replace swaps the package at target for one with content, putting the
// old one back should that fail. rename moves the new one into place:
// fileio.Rename, or a fake in tests. Each folder is moved by
// fileio.Rename, which tries again while a virus scanner has the new one,
// or a file in it, open for a moment, so that the install doesn't fail
// until its next retry.
func replace(
	inst installing,
	target string,
	content map[string][]byte,
	version string,
	rename func(string, string) error,
) error {
	tmp, err := os.MkdirTemp(inst.community, leftoverPrefix)
	if err != nil {
		return fmt.Errorf("install: %w", err)
	}

	defer removePackage(tmp)

	err = inst.stillAbove(tmp)
	if err != nil {
		return err
	}

	// Only the package under its name ever has a manifest, which makes it
	// one MSFS loads: what an install cut off at any point leaves beside
	// it never is.
	man, err := write(inst, tmp, content, version)
	if err != nil {
		return err
	}

	old, oldMan, err := moveAside(inst, target, tmp+"-old")
	if err != nil {
		return err
	}

	err = rename(tmp, target)
	if err == nil {
		err = writeManifest(inst, target, man)
		if err != nil {
			// The new one goes back to tmp, which is removed, to make
			// room for the old one.
			_ = fileio.Rename(target, tmp)
		}
	}

	if err != nil {
		putBack(inst, old, target, oldMan)

		return fmt.Errorf("install %s: %w", target, err)
	}

	if old != "" {
		removePackage(old)
	}

	return nil
}

// writeManifest writes the manifest man into the package at target, which
// has none: one there, e.g. a link planted under its name, fails it.
func writeManifest(inst installing, target string, man []byte) error {
	err := inst.check(target)
	if err != nil {
		return err
	}

	err = inst.writeIn(filepath.Join(target, manifestName), man)
	if err != nil {
		return fmt.Errorf("manifest: %w", err)
	}

	return nil
}

// putBack moves the package at old, if any, back to target, with its
// manifest; or else there is no package at all, rather than one beside
// the next install.
func putBack(inst installing, old, target string, man []byte) {
	if old != "" && fileio.Rename(old, target) == nil && man != nil {
		_ = writeManifest(inst, target, man)
	}
}

// moveAside moves the package at target, if any, to old: a folder can't be
// renamed over another. It returns old, "" without a package, and the
// manifest that setAside took.
func moveAside(inst installing, target, old string) (string, []byte, error) {
	_, err := os.Lstat(target)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return "", nil, nil // nothing there to move
	case err != nil:
		return "", nil, fmt.Errorf("replace %s: %w", target, err)
	}

	err = inst.check(target)
	if err != nil {
		return "", nil, err
	}

	err = fileio.Rename(target, old)
	if err != nil {
		return "", nil, fmt.Errorf("replace %s (is MSFS running?): %w", target, err)
	}

	err = inst.check(old)
	if err != nil {
		_ = fileio.Rename(old, target)

		return "", nil, err
	}

	man, err := setAside(old)
	if err != nil {
		// Still a package: back where it was, or there would be two.
		_ = fileio.Rename(old, target)

		return "", nil, fmt.Errorf("replace %s (is MSFS running?): %w", target, err)
	}

	return old, man, nil
}

// setAside makes the package moved to old no package MSFS loads, and
// returns its manifest, to put it back. Renamed, it keeps its time:
// another copy would take it for a leftover while it may still go back.
// The folder is held meanwhile, see removeIn: one that is a link isn't
// set aside.
func setAside(old string) ([]byte, error) {
	release, err := fileio.HoldDir(old)
	if err != nil {
		return nil, fmt.Errorf("set aside: %w", err)
	}

	defer release()

	now := time.Now()
	_ = os.Chtimes(old, now, now)

	man, err := inParent(old, func(root *os.Root, base string) ([]byte, error) {
		man, readErr := readFrom(root, old, manifestName, maxSmallFile)
		if errors.Is(readErr, fs.ErrNotExist) {
			return nil, nil
		}

		if readErr != nil {
			return nil, readErr
		}

		return man, root.Remove(filepath.Join(base, manifestName))
	})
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
	info, err := inParent(dir, func(root *os.Root, base string) (fs.FileInfo, error) {
		return root.Lstat(filepath.Join(base, "html_ui", "Plugins", pluginsXML))
	})

	return err == nil && info.Mode().IsRegular()
}

// maxSmallFile bounds what is read of a package's manifest or stamp, far
// more than either takes: another user of the PC may put a huge one in a
// Community folder they share.
const maxSmallFile = 64 << 10

func readManifest(dir string) (manifest, error) {
	var man manifest

	b, err := readIn(dir, manifestName, maxSmallFile)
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

// write writes the package with content into dir, a new folder of inst's,
// but for its manifest, which it returns. Each file is new: one there,
// e.g. a link planted under its name, fails it.
func write(inst installing, dir string, content map[string][]byte, version string) ([]byte, error) {
	now := fileTime(time.Now())
	layout := struct {
		Content []layoutEntry `json:"content"`
	}{Content: make([]layoutEntry, 0, len(content))}
	total := 0

	for name, b := range content {
		p := filepath.Join(dir, filepath.FromSlash(name))

		err := inst.writeNew(p, b)
		if err != nil {
			return nil, err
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
	if err != nil {
		return nil, fmt.Errorf("install: %w", err)
	}

	err = inst.writeNew(filepath.Join(dir, "layout.json"), append(b, '\n'))
	if err != nil {
		return nil, err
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
