package main

import (
	"fmt"
	"log"
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
)

// What Start with MSFS tells in the tray once changed.
const (
	addedTitle = "Starts with MSFS"
	addedText  = "From the next MSFS start, MSFS launches it and it quits when MSFS closes. " +
		"Keep the exe in this folder."
	removedTitle = "No longer starts with MSFS"
	removedText  = "MSFS no longer launches SkyDemonConnect."
	// addedSaved comes before the options Start with MSFS saved as
	// settings, if it saved any; addedSavedCount stands in for them where
	// they are too long for the balloon.
	addedSaved      = "Saved as settings: "
	addedSavedCount = "Options saved as settings: %d. "
)

// msfsStart is the tray's Start with MSFS: this copy's entry, of exe with
// -auto alone, in MSFS's exe.xml files, see exexml.Installs.
type msfsStart struct {
	exe string
	// installs are the exe.xml files to edit: exexml.Find, asked each
	// time, so that an MSFS installed meanwhile is seen, or a test's.
	installs func() exexml.Installs
	// saved reports whether the settings hold the options this copy was
	// started with, which save saves: until they do, an entry of ours
	// counts as set up differently. Nil: they do.
	saved func() bool
	// save, called as the entry is added, saves the options this copy was
	// started with as settings, so that every start uses them. It returns
	// those it saved, for the balloon, e.g. "udp=127.0.0.1,192.168.1.23";
	// on an error, exe.xml is left as it is. Nil saves none.
	save func() ([]string, error)
	// moved, if set, is called with true once the entry, after save, was
	// added to every exe.xml Start with MSFS counts, see exexml.Installs.State:
	// the options MSFS gave this copy are the settings' from MSFS's next
	// start on; with false once it was removed from any.
	moved func(moved bool)
	// exposed, unless nil, is who else may change exe or its folder, see
	// exposure, asked as the entry is added: an MSFS run as administrator
	// would run what they put there as administrator, which the pilot is
	// told of.
	exposed func() string
	// tidied, unless nil, is the name of a folder exe is in that is no
	// place to keep it, e.g. Downloads, "" for none, see tidiedFolder,
	// asked as the entry is added: MSFS would stop starting it, unsaid,
	// once that is tidied up.
	tidied func() string
	log    *log.Logger
}

// newMSFSStart is Start with MSFS for exe, saving the options it was
// started with in s.
func newMSFSStart(exe string, s *liveSettings, l *log.Logger) *msfsStart {
	return &msfsStart{
		exe:      exe,
		installs: exexml.Find,
		saved:    s.optionsSaved,
		save:     s.saveOptions,
		moved:    s.optionsMoved,
		exposed:  func() string { return exposure(exe, systemAccess()) },
		tidied:   func() string { return tidiedFolder(longExe(exe), tidiedDirs()) },
		log:      l,
	}
}

// tidiedText warns, after Start with MSFS added the entry, that the exe
// is in the folder it names, which gets tidied up.
const tidiedText = "MSFS starts SkyDemonConnect from the next start on, from %s. If " +
	"that folder is tidied up, MSFS stops starting it, without a word. Better: move the " +
	`SkyDemonConnect folder to one of its own, e.g. %%LOCALAPPDATA%%\Programs\SkyDemonConnect, ` +
	"start it from there, and tick Start with MSFS again."

// namedDir is a folder, by its name for the pilot, e.g. Downloads.
type namedDir struct{ name, dir string }

// tidiedFolder is the name of the first of dirs that exe is in, also
// below it, "" for none, as Windows compares paths: e.g. Downloads, where
// Extract All suggests to put the zip's folder, or the Desktop.
func tidiedFolder(exe string, dirs []namedDir) string {
	// Its folder's: the exe's name goes.
	parts := pathParts(exe)
	if len(parts) > 0 {
		parts = parts[:len(parts)-1]
	}

	for _, d := range dirs {
		in := pathParts(d.dir)
		if d.dir != "" && len(parts) >= len(in) && slices.Equal(parts[:len(in)], in) {
			return d.name
		}
	}

	return ""
}

// msfsState is what Start with MSFS shows.
type msfsState struct {
	// found: an MSFS 2024 install, with its exe.xml folder, exists.
	found bool
	// state is this copy's entry's in the exe.xml files: Other also for
	// one that is set up differently.
	state exexml.State
}

// state is what Start with MSFS shows.
func (m *msfsStart) state() msfsState {
	installs := m.installs()

	return msfsState{found: len(installs) > 0, state: m.stateOf(installs)}
}

// stateOf is the entry's state in installs, see startState.
func (m *msfsStart) stateOf(installs exexml.Installs) exexml.State {
	saved := m.saved == nil || m.saved()

	return startState(installs.State(m.exe), saved)
}

// startState is what Start with MSFS shows, of the exe.xml entry's state
// for -auto alone: an entry of ours counts as set up differently while
// the settings lack the options this copy was started with, saved, which
// ticking it saves.
func startState(entry exexml.State, saved bool) exexml.State {
	if entry == exexml.Ours && !saved {
		return exexml.Other
	}

	return entry
}

// toggle is Start with MSFS changed in the settings window: it removes this copy's own entry,
// and replaces any other, e.g. for a moved exe, other options or one
// disabled by hand, with this copy's, with -auto alone: this copy's
// options go into the settings first; an old entry's stay in the copy of
// exe.xml that Set keeps. It returns what to tell.
func (m *msfsStart) toggle() tray.Told {
	installs := m.installs()
	enable := m.stateOf(installs) != exexml.Ours

	var saved []string

	if enable && m.save != nil {
		var err error

		saved, err = m.save()
		if err != nil {
			m.log.Printf("settings: start with MSFS: %s", prose.OneLineErr(err))

			return tray.Told{Text: "Couldn't save the options as settings, so MSFS's " +
				"list of programs is left as it is:\n\n" + err.Error()}
		}
	}

	done, err := installs.Set(enable, m.exe)

	switch {
	case err != nil && len(done) == 0:
		m.log.Printf("settings: start with MSFS: exe.xml: %s", prose.OneLineErr(err))

		// The options are saved already, and apply from the next start,
		// also one by hand.
		return tray.Told{Text: "Couldn't change the list of programs MSFS starts (its " +
			"exe.xml):\n\n" + err.Error() + savedPart(saved)}
	case err != nil:
		return m.partly(enable, installs, done, saved, err)
	}

	m.log.Printf("settings: start with MSFS: %s (%s -auto)", prose.OnOff(enable), m.exe)
	m.optionsMoved(enable)

	if enable {
		return m.added(saved)
	}

	return tray.Told{Title: removedTitle, Text: removedText}
}

// added is what to tell once Start with MSFS added its entry, and saved
// the options as saved tells: in a box, should others may change the exe
// or its folder, see exposure, or the exe be in a folder that gets tidied
// up, see tidiedFolder, else in a balloon.
func (m *msfsStart) added(saved []string) tray.Told {
	warning := startWarning(startWarnings{
		exposed: m.exposed, tidied: m.tidied, exposedText: exposedStartText,
		tidiedText: tidiedText, what: "settings: start with MSFS",
	}, m.log)
	if warning != "" {
		return tray.Told{Text: warning + savedPart(saved), Warns: true}
	}

	return tray.Told{Title: addedTitle, Text: addedMessage(saved)}
}

// startWarnings are what startWarning asks and tells of a start just set
// up: exposed and tidied, see msfsStart, the texts it warns with,
// exposedText before who may change the exe, tidiedText of the folder's
// name, and what, which starts its log lines.
type startWarnings struct {
	exposed, tidied         func() string
	exposedText, tidiedText string
	what                    string
}

// startWarning is the warning of w, logged, "" for none: that others may
// change the exe or its folder, else that the exe is in a folder that
// gets tidied up.
func startWarning(w startWarnings, l *log.Logger) string {
	if who := ask(w.exposed); who != "" {
		l.Printf("%s: others may change %s", w.what, who)

		return w.exposedText + who
	}

	if name := ask(w.tidied); name != "" {
		l.Printf("%s: the exe is in %s", w.what, name)

		return fmt.Sprintf(w.tidiedText, name)
	}

	return ""
}

// ask is what f tells, "" for nil.
func ask(f func() string) string {
	if f == nil {
		return ""
	}

	return f()
}

// optionsMoved tells moved, if set, whether the entry is replaced, moved,
// or removed.
func (m *msfsStart) optionsMoved(moved bool) {
	if m.moved != nil {
		m.moved(moved)
	}
}

// partly is what to tell once toggle, with enable, changed the exe.xml
// files done of installs, but not the others, with err, in a box, and
// logs it. Some files changed, which the settings window shows next: the
// box says which, and the options saved, as no balloon does. Added to all
// the files Start with MSFS counts, it is ticked, and the options count as
// moved.
func (m *msfsStart) partly(
	enable bool,
	installs exexml.Installs,
	done []string,
	saved []string,
	err error,
) tray.Told {
	failed := slices.DeleteFunc(slices.Clone(installs), func(p string) bool {
		return slices.Contains(done, p)
	})

	m.log.Printf("settings: start with MSFS: %s for %s (%s -auto); not for %s: %s",
		prose.OnOff(enable), strings.Join(done, ", "), m.exe, strings.Join(failed, ", "),
		prose.OneLineErr(err))

	m.optionsMoved(enable && m.stateOf(installs) == exexml.Ours)

	return tray.Told{Text: partlyText(enable, done, failed) + ":\n\n" + err.Error() +
		savedPart(saved)}
}

// partlyText says that Start with MSFS added, with enable, or removed its
// entry in the exe.xml files done, but couldn't change those failed:
// whether those start the app is unknown, e.g. one that never had the
// entry, or one with an older version's.
func partlyText(enable bool, done, failed []string) string {
	names := func(paths []string) string {
		out := make([]string, len(paths))
		for i, p := range paths {
			out[i] = exexml.Name(p)
		}

		return strings.Join(out, " and ")
	}

	couldnt := "the exe.xml of " + names(failed) + " couldn't be changed"

	if enable {
		return "SkyDemonConnect starts with " + names(done) + " now, but " + couldnt
	}

	return "SkyDemonConnect no longer starts with " + names(done) + ", but " + couldnt
}

// addedMessage is the balloon text after Start with MSFS added its entry,
// with -auto alone, and saved as settings the options this copy was
// started with: as they are, or counted where that is too long.
func addedMessage(saved []string) string {
	if len(saved) == 0 {
		return addedText
	}

	text := savedText(saved) + " " + addedText
	if len(text) >= balloon.MaxText {
		return fmt.Sprintf(addedSavedCount, len(saved)) + addedText
	}

	return text
}

// savedText says which options were saved as settings.
func savedText(saved []string) string { return addedSaved + strings.Join(saved, " ") + "." }

// savedPart is savedText as a box's last paragraph, "" for none.
func savedPart(saved []string) string {
	if len(saved) == 0 {
		return ""
	}

	return "\n\n" + savedText(saved)
}
