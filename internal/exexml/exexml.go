// Package exexml adds or removes SkyDemonConnect in MSFS 2024's exe.xml, the
// list of programs the simulator starts with itself.
//
// The file is edited as text rather than re-encoded through encoding/xml,
// so that every other add-on's entry, comment and formatting is kept byte
// for byte.
package exexml

import (
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

const (
	// entryName is the <Name> of our entry.
	entryName = "SkyDemonConnect"
	// autoArg starts the entry's command line: start quietly, exit with
	// MSFS.
	autoArg = "-auto"

	// addonOpen and addonClose are the tags add writes; other add-ons may
	// write them with spaces or attributes, see addonOpenRE.
	addonOpen    = "<Launch.Addon>"
	addonClose   = "</Launch.Addon>"
	commentOpen  = "<!--"
	commentClose = "-->"
	docClose     = "</SimBase.Document>"
	// backupExt is the copy of exe.xml before our first change ever,
	// prevExt the one before our latest change.
	backupExt = ".bak-skydemonconnect"
	prevExt   = ".prev-skydemonconnect"
	// maxByte is the highest character one byte holds, as a bytewise
	// file is read.
	maxByte = 0xFF
	// manual is where the entry to add by hand is: main's page on GitHub,
	// which shows it formatted and stays current, as the entry outlives
	// updates, as the settings file's header does, and the page in the
	// release zip, as Explorer shows it, for when offline.
	manual = "https://github.com/saschagrunert/skydemon-connect/blob/main/docs/reference.md" +
		`#add-it-by-hand, or docs\reference.md (section Add it by hand) in the zip`
	// byHand is what to do about a file this package won't change.
	byHand = "; add the entry by hand, see " + manual
)

// skeleton is what a new exe.xml starts as.
const skeleton = `<?xml version="1.0" encoding="Windows-1252"?>
<SimBase.Document Type="SimConnect" version="1,0">
	<Descr>Auto launch external applications on MSFS start</Descr>
	<Filename>exe.xml</Filename>
	<Disabled>False</Disabled>
	<Launch.ManualLoad>False</Launch.ManualLoad>
</SimBase.Document>
`

var (
	// addonOpenRE and addonCloseRE find an entry's tags, also as other
	// tools write them: <Launch.Addon >, <Launch.Addon id="1">.
	addonOpenRE  = regexp.MustCompile(`<Launch\.Addon(?:\s[^>]*)?>`)
	addonCloseRE = regexp.MustCompile(`</Launch\.Addon\s*>`)
	// anyNameRE finds an entry's names, also hand-edited with extra
	// spaces.
	anyNameRE = regexp.MustCompile(`(?s)<Name>\s*(.*?)\s*</Name>`)
	// disabledRE finds an entry switched off in MSFS's own way.
	disabledRE = regexp.MustCompile(`(?i)<Disabled>\s*True\s*</Disabled>`)
	// pathRE finds the entry's <Path>, cmdRE its <CommandLine>.
	pathRE = regexp.MustCompile(`(?s)<Path>(.*?)</Path>`)
	cmdRE  = regexp.MustCompile(`(?s)<CommandLine>(.*?)</CommandLine>`)
	// declRE finds the encoding of the XML declaration, which can only be
	// at the very start of the file. [^>] keeps the match inside it.
	declRE = regexp.MustCompile(`\A\s*<\?xml\b[^>]*?\bencoding\s*=\s*["']([^"']*)["']`)

	errNoInstall = errors.New("MSFS 2024 not found (Microsoft Store or Steam). " +
		"Start MSFS once, or add the entry by hand, see " + manual)
	errChanged      = errors.New("changed while it was being edited, try again")
	errNoDocClose   = errors.New("exe.xml has no " + docClose + ", not touching it" + byHand)
	errUTF16        = errors.New("exe.xml is UTF-16 or binary, not touching it" + byHand)
	errNotEncodable = errors.New("character can't be written in exe.xml's encoding")
	errReadOnly     = errors.New("is read-only; clear Read-only in its Properties to change it")
	errBrokenLink   = errors.New("is a link to a file that isn't there, not touching it" + byHand)
	// errNoShortName is an exe's path a file can't hold, without a short
	// name, see exe.in.
	errNoShortName = errors.New("the path of SkyDemonConnect.exe has characters exe.xml " +
		"can't hold, and Windows has no short name for it: move the SkyDemonConnect folder " +
		"to one of plain letters that only you may change, see Run as administrator " +
		`in docs\reference.md, and try again`)
)

// Installs are the exe.xml files of the MSFS 2024 installations on a PC.
// The files need not exist yet.
type Installs []string

// Find returns the Installs of this PC: Microsoft Store / Xbox app, then
// Steam, as far as their user folders exist.
func Find() Installs { return find(os.Getenv("LOCALAPPDATA"), os.Getenv("APPDATA")) }

// find returns the Installs below the given profile folders.
func find(localAppData, appData string) Installs {
	var out Installs

	for _, dir := range []string{
		filepath.Join(localAppData, "Packages", storePackage, "LocalCache"),
		filepath.Join(appData, "Microsoft Flight Simulator 2024"),
	} {
		fi, err := os.Stat(dir)
		if err == nil && fi.IsDir() && filepath.IsAbs(dir) {
			out = append(out, filepath.Join(dir, "exe.xml"))
		}
	}

	return out
}

// State is what the exe.xml files say about SkyDemonConnect.
type State int

const (
	// Absent means no file has an entry for SkyDemonConnect.
	Absent State = iota
	// Other means an entry exists, but not for this exe and these options,
	// e.g. from before the exe was moved, from another copy, or disabled,
	// or only in some of the files. Set(true) replaces it, Set(false)
	// removes it.
	Other
	// Ours means every file's entry launches SkyDemonConnect from this
	// exe with these options.
	Ours
)

// State reports whether every file that can be read launches
// SkyDemonConnect from exePath with args, as Set writes them (Ours), none
// has an entry for it (Absent), or anything in between (Other): an entry
// that differs, or one only in some of the files, as a Set that failed
// for one of them leaves. A click on Other thus completes the entry rather
// than removing it. An entry marked <Disabled>True</Disabled> counts as
// Other, and so do two entries of ours in one file. A file that can't be
// read, or that Set couldn't add the entry to, e.g. one without
// </SimBase.Document> or a read-only one, is left out: otherwise a click
// would try to add to it forever, and the entry in the others could never
// be removed.
func (in Installs) State(exePath string, args []string) State {
	return in.state(exeOf(exePath, shortPath), args)
}

// Options returns the command lines of the entries of SkyDemonConnect in
// the files that can be read that start it with options besides -auto,
// e.g. "-auto -udp=192.168.1.23", each once: replacing them with an entry
// without options removes those. None without.
func (in Installs) Options() []string {
	var out []string

	for _, p := range in {
		path, err := resolve(p)
		if err != nil {
			continue
		}

		orig, _, err := readRaw(path)
		if err != nil {
			continue
		}

		doc, _, err := decodeFile(orig)
		if err != nil {
			continue
		}

		for _, line := range entryOptions(doc) {
			if !slices.Contains(out, line) {
				out = append(out, line)
			}
		}
	}

	return out
}

// Set adds (enable) or removes our entry in every file. The entry's
// command line is -auto followed by args, each quoted for the Windows
// command line as needed, e.g. "-name=My Sim". Enabling replaces an
// existing entry, also one that was disabled by hand or has other args.
//
// A file that already has this entry, once, is left as it is. Before each change
// of a file, it is copied to exe.xml.prev-skydemonconnect, and before the
// first change ever also to exe.xml.bak-skydemonconnect, which is kept from
// then on; if that fails, the file is left alone. For a file that wasn't
// there, the copies hold an exe.xml without entries, which MSFS treats as
// it treats none, so that the original never holds our entry. A file that
// can't be changed doesn't stop the others.
//
// The path is written as it is where the file's encoding holds it, as
// Windows-1252, MSFS's own, holds e.g. ä and é. Else, e.g. for a Polish or
// Cyrillic user name, it is written as Windows' short name of it, e.g.
// C:\Users\UKASZ~1\SKYDEM~1.EXE, as MSFS may not read a character
// reference, and Set fails for a path without one.
//
// It returns the files set as asked, also those that were already, and
// why the others couldn't be, joined, each error naming its file.
func (in Installs) Set(enable bool, exePath string, args []string) ([]string, error) {
	return in.set(enable, exeOf(exePath, shortPath), args)
}

// storePackage is the Microsoft Store's MSFS 2024 package, in the path
// of its exe.xml.
const storePackage = "Microsoft.Limitless_8wekyb3d8bbwe"

// Name names the MSFS install of the exe.xml at path, as Find finds it,
// e.g. "Steam's MSFS"; else path.
func Name(path string) string {
	switch {
	case strings.Contains(path, storePackage):
		return "the Microsoft Store's MSFS"
	case filepath.Base(filepath.Dir(path)) == "Microsoft Flight Simulator 2024":
		return "Steam's MSFS"
	}

	return path
}

// state is State of target.
func (in Installs) state(target exe, args []string) State {
	var ours, others, read int

	commandLine := commandLine(args)

	for _, p := range in {
		doc, exePath, ok := settable(p, target, commandLine)
		if !ok {
			continue
		}

		read++

		switch entryState(doc, exePath, commandLine) {
		case Ours:
			ours++
		case Other:
			others++
		case Absent:
		}
	}

	switch {
	case read > 0 && ours == read:
		return Ours
	case ours > 0 || others > 0:
		return Other
	}

	return Absent
}

// set is Set of target.
func (in Installs) set(enable bool, target exe, args []string) ([]string, error) {
	if len(in) == 0 {
		return nil, errNoInstall
	}

	var (
		done []string
		errs []error
	)

	commandLine := commandLine(args)

	for _, p := range in {
		err := update(p, enable, target, commandLine)
		if err != nil {
			errs = append(errs, inFile(p, err))

			continue
		}

		done = append(done, p)
	}

	return done, errors.Join(errs...)
}
