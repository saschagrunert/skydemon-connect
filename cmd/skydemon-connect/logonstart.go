package main

import (
	"errors"
	"fmt"
	"log"
	"path/filepath"
	"strings"
)

// logonName is the name Start with Windows has Windows run this copy by,
// in the user's Run key.
const logonName = "SkyDemonConnect"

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
	log             *log.Logger
	exe             string
}

// command is what Windows runs at logon: the exe, quoted, with -logon.
func (ls *logonStart) command() string { return `"` + ls.exe + `" -logon` }

// state is what Start with Windows shows; an entry that can't be read
// counts as another copy's, which ticking replaces.
func (ls *logonStart) state() logonState {
	command, off, err := ls.read(logonName)

	switch {
	case err != nil:
		ls.log.Printf("settings: start with Windows: %v", err)

		return logonOther
	case command == "":
		return logonAbsent
	case !strings.EqualFold(filepath.Clean(commandExe(command)), filepath.Clean(ls.exe)):
		return logonOther
	case off:
		return logonTurnedOff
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

var errLogon = errors.New("couldn't change the programs Windows starts")

// change ticks Start with Windows, with on, or clears it, and returns
// what changed, for the balloon, and a warning for a box, "" for none:
// see logonExposedText and logonTidiedText.
func (ls *logonStart) change(on bool) (string, string, error) {
	if !on {
		err := ls.remove(logonName)
		if err != nil {
			return "", "", fmt.Errorf("%w: %w", errLogon, err)
		}

		ls.log.Printf("settings: start with Windows: off")

		return logonOffText, "", nil
	}

	err := ls.set(logonName, ls.command())
	if err != nil {
		return "", "", fmt.Errorf("%w: %w", errLogon, err)
	}

	ls.log.Printf("settings: start with Windows: on (%s)", ls.command())

	if who := ask(ls.exposed); who != "" {
		ls.log.Printf("settings: start with Windows: others may change %s", who)

		return logonOnText, logonExposedText + who, nil
	}

	if name := ask(ls.tidied); name != "" {
		ls.log.Printf("settings: start with Windows: the exe is in %s", name)

		return logonOnText, fmt.Sprintf(logonTidiedText, name), nil
	}

	return logonOnText, "", nil
}
