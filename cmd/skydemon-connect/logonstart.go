package main

import (
	"errors"
	"fmt"
	"log"
	"path/filepath"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

// logonName is the name Start with Windows has Windows run this copy by,
// in the user's Run key.
const logonName = appName

// What Start with Windows tells once changed.
const (
	logonOnText  = "starts with Windows"
	logonOffText = "no longer starts with Windows"
	// logonExposedText warns, after Start with Windows was ticked, that
	// others may change the exe, before who may.
	logonExposedText = "SkyDemonConnect starts with Windows now, but other users of this PC " +
		"may change it or its folder, and what they put there would run as you at each " +
		"logon. Move the SkyDemonConnect folder into your profile, e.g. " +
		`%LOCALAPPDATA%\Programs\SkyDemonConnect, and tick Start with Windows there.` +
		"\n\nWho may change it: "
	// logonTidiedText warns, after Start with Windows was ticked, that the
	// exe is in the folder it names, which gets tidied up.
	logonTidiedText = "SkyDemonConnect starts with Windows now, from %s. If that folder is " +
		"tidied up, it stops starting, without a word. Better: move the SkyDemonConnect " +
		`folder to one of its own, e.g. %%LOCALAPPDATA%%\Programs\SkyDemonConnect, start it ` +
		"from there, and tick Start with Windows again."
)

// logonState is what Start with Windows shows.
type logonState int

const (
	// logonAbsent: Windows doesn't run SkyDemonConnect at logon.
	logonAbsent logonState = iota
	// logonOurs: it runs this copy.
	logonOurs
	// logonOther: it runs another copy, e.g. of a folder it was moved
	// from, which ticking replaces with this one.
	logonOther
	// logonTurnedOff: it would run this copy, but Task Manager's Startup
	// apps turned it off, which ticking turns on again.
	logonTurnedOff
	// logonDiffers: it runs this copy, but the settings lack the options
	// this copy was started with: ticked all the same, as it runs this
	// copy; unticking, then ticking it again, saves them, see change.
	logonDiffers
)

// logonStart is Start with Windows: this copy, with -logon, in the user's
// Run key, by logonName.
type logonStart struct {
	// read, set and remove are win.LogonStart, win.SetLogonStart and
	// win.RemoveLogonStart, or a test's.
	read   func(name string) (string, bool, error)
	set    func(name, command string) error
	remove func(name string) error
	// exposed and tidied are as msfsStart's, asked as it is ticked.
	exposed, tidied func() string
	// saved and save are msfsStart's, nil for none: the options this copy
	// was started with go into the settings as it is ticked, so that the
	// copy Windows starts runs as this one does.
	saved func() bool
	save  func(entries []string) (savedOptions, error)
	// off, unless nil, is why Start with Windows can't be changed, ""
	// when it can, see logonOff.
	off func() string
	log *log.Logger
	exe string
}

// command is what Windows runs at logon: the exe, quoted, with -logon.
func (ls *logonStart) command() string { return `"` + ls.exe + `" -logon` }

// state is what Start with Windows shows; an entry that can't be read
// counts as another copy's, which ticking replaces. Paths are compared by
// their long names, as Windows may give the exe's short one, e.g.
// SKYDEM~1.EXE, see longExe.
func (ls *logonStart) state() logonState {
	command, off, err := ls.read(logonName)

	switch {
	case err != nil:
		ls.log.Printf("settings: start with Windows: %v", err)

		return logonOther
	case command == "":
		return logonAbsent
	case !sameExe(commandExe(command), ls.exe):
		return logonOther
	case off:
		return logonTurnedOff
	case ls.saved != nil && !ls.saved():
		return logonDiffers
	}

	return logonOurs
}

// commandExe is the program of a command line: in quotes, or up to the
// first space.
func commandExe(command string) string {
	command = strings.TrimSpace(command)
	if rest, ok := strings.CutPrefix(command, `"`); ok {
		exe, _, _ := strings.Cut(rest, `"`)

		return exe
	}

	exe, _, _ := strings.Cut(command, " ")

	return exe
}

// sameExe reports whether a and b are the same exe, as Windows compares
// paths: in any case, and, only should they differ so, by their long
// names, see longExe, which aren't asked for of a share's path, see
// fileio.OnShare: one that doesn't answer would keep the Settings waiting.
func sameExe(a, b string) bool {
	if strings.EqualFold(filepath.Clean(a), filepath.Clean(b)) {
		return true
	}

	if fileio.OnShare(a) || fileio.OnShare(b) {
		return false
	}

	return strings.EqualFold(filepath.Clean(longExe(a)), filepath.Clean(longExe(b)))
}

var errLogon = errors.New("couldn't change the programs Windows starts")

// change ticks Start with Windows, with on, or clears it, and returns
// what changed, for the balloon, and a warning for a box, "" for none:
// see logonExposedText and logonTidiedText. Ticked, it saves the options
// this copy was started with as settings first, see saveOptions, which
// the copy Windows starts reads: if that fails, the Run key is left as
// it is.
func (ls *logonStart) change(on bool) (string, string, error) {
	if !on {
		err := ls.remove(logonName)
		if err != nil {
			return "", "", fmt.Errorf("%w: %w", errLogon, err)
		}

		ls.log.Printf("settings: start with Windows: off")

		return logonOffText, "", nil
	}

	var saved savedOptions

	if ls.save != nil {
		var err error

		saved, err = ls.save(nil)
		if err != nil {
			return "", "", fmt.Errorf("couldn't save the options as settings, so Start "+
				"with Windows is left as it is: %w", err)
		}
	}

	err := ls.set(logonName, ls.command())
	if err != nil {
		// The options are saved already, and apply from the next start.
		if s := partlySaved(saved, true); s != "" {
			return "", "", fmt.Errorf("%w: %w\n\n%s", errLogon, err, s)
		}

		return "", "", fmt.Errorf("%w: %w", errLogon, err)
	}

	ls.log.Printf("settings: start with Windows: on (%s)", ls.command())

	text := logonOnText
	if len(saved.Saved) > 0 {
		text += ", with the options saved as settings: " + strings.Join(saved.Saved, " ")
	}

	return text, startWarning(startWarnings{
		exposed: ls.exposed, tidied: ls.tidied, exposedText: logonExposedText,
		tidiedText: logonTidiedText, what: "settings: start with Windows",
	}, ls.log), nil
}

// logonOtherUserText greys out Start with Windows in a copy run as
// administrator as another Windows user, e.g. by an MSFS run as
// administrator with another account's password: the Run key it writes
// is that account's, not the desktop's user's.
const logonOtherUserText = "runs as another Windows user"

// logonOff is why Start with Windows can't be changed, "" when it can: a
// copy run as administrator, as elevated tells, whose user isn't the
// desktop's, as desktopIsSelf tells.
func logonOff(elevated, desktopIsSelf func() bool) string {
	if elevated() && !desktopIsSelf() {
		return logonOtherUserText
	}

	return ""
}
