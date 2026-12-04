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

//go:embed all:package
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
	// Refused is why a copy run as administrator didn't install or
	// update the package, or, left Outdated, wouldn't once MSFS is
	// closed, nil if it did or would: a folder on the way is a link, or
	// others may replace it, or it can't be told, see Owners. Trying
	// again doesn't change it; a copy run without administrator rights
	// installs it.
	Refused error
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

// Install brings the package up to date in the Community folder named by
// the UserCfg.opt in each of userDirs, MSFS's user folders (where exe.xml
// is). version is SkyDemonConnect's, for the package's manifest, and token
// the one to install with it, see Token; "" installs none, and the
// plugins then check nothing. A package with another token is older.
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
func Install(userDirs []string, version, token string, replace bool, owners *Owners) []Result {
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

		r := installInto(community, content, version, token, replace, owners)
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

// installing is the Community folder an install changes, and whom to ask
// before each change, see Install; held, unless nil, the Community folder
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
// as files returns them with token in them, stamped with version and token:
// see stamp.
func installInto(
	community string,
	content map[string][]byte,
	version, token string,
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

	return inst.bringUp(content, version, token, update, unsafe)
}

// bringUp is installInto's in inst's Community folder, held, with why
// it isn't safe to change, unsafe, nil if it is: what it holds of the
// package is changed only if it is.
func (inst installing) bringUp(
	content map[string][]byte,
	version, token string,
	update bool,
	unsafe error,
) Result {
	var r Result

	target := filepath.Join(inst.community, Name)

	state, err := installed(target, content, version)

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
			r.Err = replace(inst, target, stamped(content, version, token), version, os.Rename)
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
	root, err := os.OpenRoot(filepath.Dir(dir))
	if err != nil {
		return false
	}

	defer func() { _ = root.Close() }()

	_, err = root.Stat(filepath.Join(filepath.Base(dir), "layout.json"))
	if err != nil {
		return false
	}

	for name, want := range content {
		got, err := readFrom(root, dir, filepath.FromSlash(name), int64(len(want)))
		if err != nil || !bytes.Equal(got, want) {
			return false
		}
	}

	return true
}

// readIn reads the file of name in dir, a package's folder in the
// Community folder, at most n bytes of it, see readFrom.
func readIn(dir, name string, n int64) ([]byte, error) {
	root, err := os.OpenRoot(filepath.Dir(dir))
	if err != nil {
		return nil, err
	}

	defer func() { _ = root.Close() }()

	return readFrom(root, dir, name, n)
}

// readFrom reads the file of name in dir, a package's folder in root,
// its Community folder, at most n bytes of it. Through root, no link,
// e.g. a junction another user of the PC put in a Community folder they
// share, leads the read out of it: e.g. to a named pipe of theirs,
// which would hold the read up, or a share, which would send them the
// user's sign-in. Each error names the file: os's *fs.PathError, or
// fileio.ErrTooBig.
func readFrom(root *os.Root, dir, name string, n int64) ([]byte, error) {
	f, err := root.Open(filepath.Join(filepath.Base(dir), name))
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

// check returns why dir, the Community folder or one below it, isn't safe
// to change, see Install; nil if it is, or there is no one to ask.
func (inst installing) check(dir string) error {
	if inst.owners == nil {
		return nil
	}

	rel, err := filepath.Rel(inst.community, dir)

	switch {
	case err == nil && rel == ".":
		return nil
	case err != nil || !filepath.IsLocal(rel):
		return fmt.Errorf("%s %w", dir, errNotBelow)
	}

	p := inst.community
	for name := range strings.SplitSeq(rel, string(filepath.Separator)) {
		p = filepath.Join(p, name)

		err = inst.checkOne(p)
		if err != nil {
			return err
		}
	}

	return nil
}

// hold holds the Community folder open, for a copy run as administrator,
// see fileio.Hold, to Release once done, nil where it can't, and returns
// why it isn't safe to change: it, or a folder above it, is a link,
// others may replace it, or what is in it, or move a folder above it, or
// it can't be told, see Install; nil if it is safe. blind reports that
// it isn't even safe to look in it: a link on the way that others may
// have put there, which could lead a read, as the administrator, e.g. to
// a share of theirs. The folders are asked from the drive's root down,
// so that none is opened through such a link: only the path as written
// is asked, not where a link of the user's own leads, which writes
// through it then refuse, see errUnsafeLink.
func (inst installing) hold() (*fileio.Held, bool, error) {
	above := inst.checkAboveAll()
	if above.behind != nil {
		return nil, true, above.behind
	}

	held, err := fileio.Hold(inst.community)
	link := errors.Is(err, fileio.ErrNotDir)

	switch {
	case link && above.exposure != nil:
		return nil, true, fmt.Errorf("%s %w, below %w", inst.community, errUnsafeLink,
			above.exposure)
	case link:
		err = fmt.Errorf("%s %w", inst.community, errUnsafeLink)
	case errors.Is(err, fs.ErrNotExist):
		err = fmt.Errorf("community folder: %w", err)
	case err != nil:
		err = unchecked(inst.community, "whether it is a folder", err)
	default:
		err = inst.checkOne(inst.community)
	}

	if above.unsafe != nil {
		err = above.unsafe
	}

	return held, false, err
}

// blind reports whether a copy run as administrator isn't to look in
// inst's Community folder at all, as hold tells, but without holding it:
// e.g. to read the token there, see Token. A Community folder that isn't
// there, e.g. on a drive unplugged, is none.
func (inst installing) blind() bool {
	above := inst.checkAboveAll()

	switch {
	case above.behind != nil:
		return true
	case above.exposure == nil:
		return false
	}

	link, err := inst.owners.Linked(inst.community)
	if errors.Is(err, fs.ErrNotExist) {
		return false
	}

	return link || err != nil
}

// aboveChecked is what checkAboveAll tells of the folders above the
// Community folder: the first reason one isn't safe, unsafe, nil for
// none; why the first that others may move, or what is in it, or that
// couldn't be told, is, exposure, nil for none, also of where a link of
// the user's own leads; and, once a link came below that one, why it is
// a link there, behind.
type aboveChecked struct {
	unsafe, exposure, behind error
}

// checkAboveAll asks the folders above the Community folder, from the
// drive's root down, see checkAbove, and stops at a link below one
// exposed, not to open anything through that link: see aboveChecked.
// Only the path as written is asked, and, of a link on it, who may move
// where it leads, as others could put a link of theirs there. A folder
// that isn't there, e.g. on a drive unplugged, exposes nothing.
func (inst installing) checkAboveAll() aboveChecked {
	var (
		above []string
		got   aboveChecked
	)

	for p := inst.community; filepath.Dir(p) != p; {
		p = filepath.Dir(p)
		above = append(above, p)
	}

	for _, p := range slices.Backward(above) {
		err := inst.checkAbove(p)

		switch {
		case err == nil:
			continue
		case errors.Is(err, errUnsafeLink) && got.exposure != nil:
			got.behind = fmt.Errorf("%w, below %w", err, got.exposure)

			return got
		case errors.Is(err, errUnsafeLink):
			got.exposure = inst.whereLeads(p)
		case !errors.Is(err, fs.ErrNotExist):
			got.exposure = cmpOr(got.exposure, err)
		}

		got.unsafe = cmpOr(got.unsafe, err)
	}

	return got
}

// whereLeads returns why where the link p, of the user's own, leads
// exposes what is below it: others may move it, or what is in it, or it
// can't be told; nil if not, or if it leads nowhere.
func (inst installing) whereLeads(p string) error {
	who, err := inst.owners.Above(p)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return nil
	case err != nil:
		return unchecked(p, "who may move where it leads", err)
	case len(who) > 0:
		return fmt.Errorf("where %s leads %w: %s", p, errUntrusted, strings.Join(who, ", "))
	}

	return nil
}

// cmpOr is first, unless nil, else then.
func cmpOr(first, then error) error {
	if first != nil {
		return first
	}

	return then
}

// stillAbove returns why the folder above p, a folder just made in it, or
// found there, of a copy run as administrator, may not have been the one
// checked when p was made: it became a link meanwhile, as an empty folder
// can be made a junction by one who may add to it; with p in it, it
// can't be any more. The Community folder is asked by its hold, see
// fileio.Held.Still, the others as Owners.Linked tells.
func (inst installing) stillAbove(p string) error {
	if inst.owners == nil {
		return nil
	}

	above := filepath.Dir(p)
	if above == inst.community && inst.held != nil {
		err := inst.held.Still()
		if err != nil {
			return fmt.Errorf("%s %w: %w", above, errUnsafeLink, err)
		}

		return nil
	}

	link, err := inst.owners.Linked(above)

	switch {
	case err != nil:
		return unchecked(above, "whether it is a link", err)
	case link:
		return fmt.Errorf("%s %w", above, errUnsafeLink)
	}

	return nil
}

// checkAbove returns why the folder p, above the Community folder, isn't
// safe on the way: it is a link, or others may move it, or what is in it.
func (inst installing) checkAbove(p string) error {
	return inst.checkWith(p, inst.owners.Above, "move")
}

// checkOne returns why the folder p, below the Community folder, isn't
// safe to change on the way: it is a link, or others may replace it.
func (inst installing) checkOne(p string) error {
	return inst.checkWith(p, inst.owners.Others, "replace")
}

// checkWith returns why the folder p isn't safe: it is a link, or others
// tells of others who may change it as what says, e.g. "replace".
func (inst installing) checkWith(
	p string,
	others func(string) ([]string, error),
	what string,
) error {
	link, err := inst.owners.Linked(p)

	switch {
	case err != nil:
		return unchecked(p, "whether it is a link", err)
	case link:
		return fmt.Errorf("%s %w", p, errUnsafeLink)
	}

	who, err := others(p)

	switch {
	case err != nil:
		return unchecked(p, "who may "+what+" it", err)
	case len(who) > 0:
		return fmt.Errorf("%s %w: %s", p, errUntrusted, strings.Join(who, ", "))
	}

	return nil
}

// unchecked is err, of asking of the folder p what says, e.g. "whether
// it is a link", as a refusal, see refused: a folder that can't be told
// safe isn't, e.g. one on a drive without access lists, such as FAT32,
// which everyone may change. One open in another program for a moment,
// see fileio.InUse, isn't, so that it is asked again, nor one that isn't
// there, e.g. on a drive unplugged.
func unchecked(p, what string, err error) error {
	if fileio.InUse(err) || errors.Is(err, fs.ErrNotExist) {
		return fmt.Errorf("%s, %s: %w", p, what, err)
	}

	return fmt.Errorf("%s %w, as it can't tell %s: %w", p, errUntrusted, what, err)
}

// replace swaps the package at target for one with content, putting the
// old one back should that fail. rename moves the new one into place:
// os.Rename, or a fake in tests.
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
			_ = os.Rename(target, tmp)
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
	if old != "" && os.Rename(old, target) == nil && man != nil {
		_ = writeManifest(inst, target, man)
	}
}

// moveAside moves the package at target, if any, to old: a folder can't be
// renamed over another. It returns old, "" without a package, and the
// manifest that setAside took.
func moveAside(inst installing, target, old string) (string, []byte, error) {
	_, err := os.Lstat(target)
	if err != nil {
		return "", nil, nil //nolint:nilerr // nothing there to move
	}

	err = inst.check(target)
	if err != nil {
		return "", nil, err
	}

	err = os.Rename(target, old)
	if err != nil {
		return "", nil, fmt.Errorf("replace %s (is MSFS running?): %w", target, err)
	}

	err = inst.check(old)
	if err != nil {
		_ = os.Rename(old, target)

		return "", nil, err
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

	root, err := os.OpenRoot(filepath.Dir(old))
	if err != nil {
		return nil, fmt.Errorf("set aside: %w", err)
	}

	defer func() { _ = root.Close() }()

	man, err := readFrom(root, old, manifestName, maxSmallFile)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}

	if err == nil {
		err = root.Remove(filepath.Join(filepath.Base(old), manifestName))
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
	root, err := os.OpenRoot(filepath.Dir(dir))
	if err != nil {
		return false
	}

	defer func() { _ = root.Close() }()

	info, err := root.Lstat(filepath.Join(filepath.Base(dir), "html_ui", "Plugins", pluginsXML))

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

// writeNew writes b to the new file p, in a folder of the package being
// written, which it makes first, see mkdirAll.
func (inst installing) writeNew(p string, b []byte) error {
	err := inst.mkdirAll(filepath.Dir(p))
	if err == nil {
		err = inst.writeIn(p, b)
	}

	if err != nil {
		return fmt.Errorf("install: %w", err)
	}

	return nil
}

// writeIn writes b to the new file p with fileio.WriteNew, in a folder
// checked: for a copy run as administrator, held meanwhile, see
// fileio.Hold, as another user who may add files to it could make it a
// junction while it is empty.
func (inst installing) writeIn(p string, b []byte) error {
	if inst.owners == nil {
		return fileio.WriteNew(p, b)
	}

	held, err := fileio.Hold(filepath.Dir(p))
	if errors.Is(err, fileio.ErrNotDir) {
		return fmt.Errorf("%s %w", filepath.Dir(p), errUnsafeLink)
	}

	if err != nil {
		return err
	}

	defer held.Release()

	err = held.WriteNew(filepath.Base(p), b)
	if errors.Is(err, fileio.ErrNotDir) {
		return fmt.Errorf("%s %w: %w", filepath.Dir(p), errUnsafeLink, err)
	}

	return err
}

// mkdirAll makes dir, below the Community folder, and the folders on the
// way, a level at a time, each checked, see checkOne, before going into
// it, and the one above it again once it is there, see stillAbove: a
// junction planted on the way stops it before anything is written there.
// The empty folder it made where such a junction leads, between the
// check and os.Mkdir, is left.
func (inst installing) mkdirAll(dir string) error {
	rel, err := filepath.Rel(inst.community, dir)

	switch {
	case err == nil && rel == ".":
		return nil
	case err != nil || !filepath.IsLocal(rel):
		return fmt.Errorf("%s %w", dir, errNotBelow)
	}

	p := inst.community
	for name := range strings.SplitSeq(rel, string(filepath.Separator)) {
		p = filepath.Join(p, name)

		err = os.Mkdir(p, dirMode)
		if err != nil && !errors.Is(err, fs.ErrExist) {
			return fmt.Errorf("make folder: %w", err)
		}

		err = inst.checkMade(p)
		if err != nil {
			return err
		}
	}

	return nil
}

// checkMade returns why the folder p, just made or found by mkdirAll,
// isn't safe to go into, see checkOne, or the one above it is no longer
// the one checked, see stillAbove; nil without one to ask.
func (inst installing) checkMade(p string) error {
	if inst.owners == nil {
		return nil
	}

	err := inst.checkOne(p)
	if err != nil {
		return err
	}

	return inst.stillAbove(p)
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
