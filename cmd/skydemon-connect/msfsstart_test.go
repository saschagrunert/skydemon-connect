package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
)

var errSettingsUnsaved = errors.New("the settings can't be written")

// Start with MSFS ticks and unticks: each click flips the entry, which
// has -auto alone, and logs it. Adding it saves this copy's options, and
// those of the entry it replaces, as settings first.
func TestToggleMSFS(t *testing.T) {
	t.Parallel()

	installs := exexml.Installs{filepath.Join(t.TempDir(), "exe.xml")}
	exe := `C:\Tools\SkyDemonConnect\SkyDemonConnect.exe`
	l, logs := testutil.Logger()

	var (
		saved   bool
		entries [][]string
		moves   []bool
	)

	start := &msfsStart{
		exe:      exe,
		installs: func() exexml.Installs { return installs },
		saved:    func() bool { return saved },
		moved:    func(moved bool) { moves = append(moves, moved) },
		save: func(old []string) (savedOptions, error) {
			entries = append(entries, old)
			saved = true

			return savedOptions{
				Saved: []string{"name=My Sim"}, Skipped: []string{"udp=192.168.1.9"},
			}, nil
		},
		log: l,
	}

	// click is a click on Start with MSFS, which tells in a balloon.
	click := func() tray.Told {
		told := start.toggle()
		if told.Title == "" {
			t.Errorf("box %q", told.Text)
		}

		return told
	}

	// Without the options saved, even this copy's entry is set up
	// differently: the click saves them, and keeps the entry.
	var told tray.Told

	for _, want := range []exexml.State{exexml.Ours, exexml.Absent, exexml.Ours} {
		told = click()

		if got := installs.State(exe, nil); got != want {
			t.Fatalf("after a click: %v, want %v", got, want)
		}
	}

	if len(entries) != 2 || entries[0] != nil || entries[1] != nil {
		t.Errorf("options saved with the entries %q", entries)
	}

	line := func(on string) string {
		return "settings: start with MSFS: " + on + " (" + exe + " -auto)\n"
	}
	if want := line("on") + line("off") + line("on"); logs.String() != want {
		t.Errorf("log %q, want %q", logs, want)
	}

	if want := (tray.Told{Title: addedTitle, Text: addedMessage(savedOptions{
		Saved: []string{"name=My Sim"}, Skipped: []string{"udp=192.168.1.9"},
	})}); told != want {
		t.Errorf("balloon %+v, want %+v", told, want)
	}

	if got := start.state(); got != (msfsState{found: true, state: exexml.Ours}) {
		t.Errorf("ticked: %+v", got)
	}

	saved = false

	if got := start.state(); got.state != exexml.Other {
		t.Errorf("an entry of ours, the options not saved: %+v, not set up differently", got)
	}

	click()

	if !saved || len(entries) != 3 || installs.State(exe, nil) != exexml.Ours {
		t.Errorf("not saved: %v, %q", saved, entries)
	}

	// An older version's entry with options: they go to the settings, and
	// the entry has -auto alone.
	_, err := installs.Set(true, exe, []string{"-udp=127.0.0.1,192.168.1.23"})
	if err != nil {
		t.Fatal(err)
	}

	click()

	if want := []string{"-auto -udp=127.0.0.1,192.168.1.23"}; !slices.Equal(entries[3], want) ||
		installs.State(exe, nil) != exexml.Ours {
		t.Errorf("old entry: options %q, state %v", entries[3], installs.State(exe, nil))
	}

	// Each of the four clicks that added the entry moved the options; the
	// one that removed it took that back.
	if want := []bool{true, false, true, true, true}; !slices.Equal(moves, want) {
		t.Errorf("options moved %v, want %v", moves, want)
	}
}

// When the options can't be saved, exe.xml stays as it is, and a box
// says why.
func TestToggleMSFSNotSaved(t *testing.T) {
	t.Parallel()

	installs := exexml.Installs{filepath.Join(t.TempDir(), "exe.xml")}
	exe := `C:\Tools\SkyDemonConnect\SkyDemonConnect.exe`

	start := &msfsStart{
		exe:      exe,
		installs: func() exexml.Installs { return installs },
		save: func([]string) (savedOptions, error) {
			return savedOptions{}, errSettingsUnsaved
		},
		log: testutil.Log(t),
	}

	told := start.toggle()

	if installs.State(exe, nil) != exexml.Absent || told.Title != "" ||
		!strings.Contains(told.Text, errSettingsUnsaved.Error()) {
		t.Errorf("state %v, told %+v", installs.State(exe, nil), told)
	}
}

// With one install's exe.xml changed and the other's not, a box says
// which install changed, whose exe.xml couldn't be, and why, and what
// became of the options: those of old entries left out or dropped only
// if the file left as it is holds none, else the log names them. The log
// names both files; no balloon says it starts with MSFS. Ticked then,
// as the menu leaves out a file it can't change, e.g. one without
// </SimBase.Document> or a read-only one, the options count as moved;
// set up differently, e.g. as a copy before the change couldn't be written,
// they don't.
func TestToggleMSFSPartly(t *testing.T) {
	t.Parallel()

	exe := `C:\Tools\SkyDemonConnect\SkyDemonConnect.exe`
	saved := savedOptions{Saved: []string{"name=My Sim"}, Dropped: []string{"-nope"}}

	for _, tc := range []struct {
		name  string
		store func(t *testing.T, path string)
		moved bool
		tail  string
		// windows: only Windows can't replace the file so made.
		windows bool
	}{
		{
			"no document end",
			func(t *testing.T, path string) {
				t.Helper()

				err := os.WriteFile(path, []byte("<SimBase.Document>\r\n"), 0o600)
				if err != nil {
					t.Fatal(err)
				}
			},
			true, "Saved as settings: name=My Sim. " + addedDropped + "-nope.", false,
		},
		{
			"read-only, old entry",
			func(t *testing.T, path string) {
				t.Helper()

				oldEntry(t, path, exe)

				err := os.Chmod(path, 0o400)
				if err != nil {
					t.Fatal(err)
				}

				t.Cleanup(func() { _ = os.Chmod(path, 0o600) })
			},
			true, "Saved as settings: name=My Sim. " + partlyLog, true,
		},
		{
			"no copy before, old entry",
			func(t *testing.T, path string) {
				t.Helper()

				oldEntry(t, path, exe)

				// The copy before the latest change can't be written.
				prev := path + ".prev-skydemonconnect"

				err := os.Remove(prev)
				if err == nil {
					err = os.Mkdir(prev, 0o750)
				}

				if err != nil {
					t.Fatal(err)
				}
			},
			false, "Saved as settings: name=My Sim. " + partlyLog, false,
		},
	} {
		if tc.windows && runtime.GOOS != "windows" {
			continue
		}

		steam := filepath.Join(t.TempDir(), "Microsoft Flight Simulator 2024", "exe.xml")
		store := filepath.Join(t.TempDir(), "Packages", "Microsoft.Limitless_8wekyb3d8bbwe",
			"LocalCache", "exe.xml")

		for _, path := range []string{steam, store} {
			err := os.MkdirAll(filepath.Dir(path), 0o750)
			if err != nil {
				t.Fatal(err)
			}
		}

		tc.store(t, store)

		installs := exexml.Installs{store, steam}
		l, logs := testutil.Logger()

		var moved []bool

		start := &msfsStart{
			exe: exe, installs: func() exexml.Installs { return installs }, log: l,
			save:  func([]string) (savedOptions, error) { return saved, nil },
			moved: func(m bool) { moved = append(moved, m) },
		}

		told := start.toggle()

		want := "SkyDemonConnect starts with Steam's MSFS now, but the exe.xml of the " +
			"Microsoft Store's MSFS couldn't be changed:\n\n"
		if told.Title != "" || !strings.HasPrefix(told.Text, want) ||
			!strings.HasSuffix(told.Text, "\n\n"+tc.tail) {
			t.Errorf("%s: told %+v, want a box %q…%q", tc.name, told, want, tc.tail)
		}

		if !slices.Equal(moved, []bool{tc.moved}) {
			t.Errorf("%s: moved %v, want %v", tc.name, moved, tc.moved)
		}

		if got := logs.String(); !strings.Contains(got, "settings: start with MSFS: on for "+
			steam+" ("+exe+" -auto); not for "+store+": ") {
			t.Errorf("%s: log %q", tc.name, got)
		}
	}
}

// With no exe.xml changed at all, the box says so, and that the options
// are saved as settings all the same, which apply from the next start.
// The log tells why for each install on one line, which gives each line
// its time and prefix.
func TestToggleMSFSNoneChanged(t *testing.T) {
	t.Parallel()

	installs := make(exexml.Installs, 0, 2)

	for range 2 {
		path := filepath.Join(t.TempDir(), "exe.xml")

		err := os.WriteFile(path, []byte("<SimBase.Document>\r\n"), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		installs = append(installs, path)
	}

	l, logs := testutil.Logger()
	start := &msfsStart{
		exe: `C:\Tools\SkyDemonConnect\SkyDemonConnect.exe`, log: l,
		installs: func() exexml.Installs { return installs },
		save: func([]string) (savedOptions, error) {
			return savedOptions{Saved: []string{"udp=192.168.1.5"}}, nil
		},
	}

	told := start.toggle()

	if told.Title != "" ||
		!strings.HasPrefix(told.Text, "Couldn't change the list of programs MSFS starts") ||
		!strings.HasSuffix(told.Text, "\n\nSaved as settings: udp=192.168.1.5.") {
		t.Errorf("told %+v", told)
	}

	if got := logs.String(); strings.Count(got, "\n") != 1 ||
		!strings.Contains(got, installs[0]) || !strings.Contains(got, installs[1]) {
		t.Errorf("log %q", got)
	}
}

// oldEntry writes an older version's entry for exe, with an option, to
// the exe.xml at path.
func oldEntry(t *testing.T, path, exe string) {
	t.Helper()

	_, err := exexml.Installs{path}.Set(true, exe, []string{"-udp=192.168.1.9"})
	if err != nil {
		t.Fatal(err)
	}
}

func TestAddedMessage(t *testing.T) {
	t.Parallel()

	saved := []string{"udp=127.0.0.1,192.168.1.23", "no-route=true"}
	skipped := []string{"udp=192.168.1.9"}
	many := make([]string, 12)
	hundred := slices.Repeat([]string{"-nope"}, 100)

	for i := range many {
		many[i] = "routes=D:\\SkyDemon\\Routes" + strings.Repeat("x", i)
	}

	for _, tc := range []struct {
		name    string
		options savedOptions
		want    string
	}{
		// A new entry, or options saved already, needs no settings line.
		{"none saved", savedOptions{}, addedText},
		{
			"some saved",
			savedOptions{Saved: saved},
			"Saved as settings: udp=127.0.0.1,192.168.1.23 no-route=true. " + addedText,
		},
		{
			"some left out",
			savedOptions{Saved: saved, Skipped: skipped},
			"Saved as settings: udp=127.0.0.1,192.168.1.23 no-route=true. " +
				"Left out, as the settings have others: udp=192.168.1.9. " + addedText,
		},
		{
			"some dropped",
			savedOptions{Dropped: []string{"-nope", "-udp"}},
			"Dropped, as they don't work: -nope -udp. " + addedText,
		},
		{
			"too many",
			savedOptions{Saved: many, Skipped: many},
			"Options saved as settings: 12. " +
				"Options left out, as the settings have others: 12 (see the log). " + addedText,
		},
		{
			"too many of each",
			savedOptions{Saved: many, Skipped: many, Dropped: many},
			"Options saved as settings: 12. " +
				"Options left out, as the settings have others: 12 (see the log). " +
				"Options dropped, as they don't work: 12 (see the log). " + addedText,
		},
		// Counted, a hundred of each leave no room for the general text.
		{
			"a hundred of each",
			savedOptions{Saved: hundred, Skipped: hundred, Dropped: hundred},
			"Options saved as settings: 100. " +
				"Options left out, as the settings have others: 100 (see the log). " +
				"Options dropped, as they don't work: 100 (see the log). ",
		},
	} {
		got := addedMessage(tc.options)
		if got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}

		if len(got) >= balloon.MaxText {
			t.Errorf("%s: too long for a balloon: %q", tc.name, got)
		}
	}
}

// After a Start with MSFS that changed some files only, the box names the
// options saved, and those left out or dropped only if every old entry
// was replaced: else the log does.
func TestPartlySaved(t *testing.T) {
	t.Parallel()

	all := savedOptions{
		Saved: []string{"name=My Sim"}, Skipped: []string{"udp=192.168.1.9"},
		Dropped: []string{"-nope"},
	}

	for _, tc := range []struct {
		name  string
		saved savedOptions
		done  bool
		want  string
	}{
		{"none", savedOptions{}, false, ""},
		{
			"all replaced", all, true, "Saved as settings: name=My Sim. Left out, as the " +
				"settings have others: udp=192.168.1.9. Dropped, as they don't work: -nope.",
		},
		{"one left", all, false, "Saved as settings: name=My Sim. " + partlyLog},
		{"one left, saved only", savedOptions{Saved: all.Saved}, false, "Saved as settings: name=My Sim."},
	} {
		if got := partlySaved(tc.saved, tc.done); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}
	}
}

// An entry of ours counts as set up differently until the settings hold
// this copy's options; the other states stay.
func TestStartState(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		entry exexml.State
		saved bool
		want  exexml.State
	}{
		{exexml.Ours, true, exexml.Ours},
		{exexml.Ours, false, exexml.Other},
		{exexml.Other, true, exexml.Other},
		{exexml.Other, false, exexml.Other},
		{exexml.Absent, true, exexml.Absent},
		{exexml.Absent, false, exexml.Absent},
	} {
		if got := startState(tc.entry, tc.saved); got != tc.want {
			t.Errorf("startState(%v, saved %v) = %v, want %v", tc.entry, tc.saved, got, tc.want)
		}
	}
}

// What Start with MSFS tells fits NOTIFYICONDATAW's Info (256) and
// InfoTitle (64), and says MSFS, not "the sim".
func TestStartBalloonTexts(t *testing.T) {
	t.Parallel()

	for _, b := range [][2]string{{addedTitle, addedText}, {removedTitle, removedText}} {
		if len(b[0]) >= 64 || len(b[1]) >= balloon.MaxText {
			t.Errorf("too long: %q", b)
		}

		if strings.Contains(b[0]+b[1], "sim ") {
			t.Errorf("says sim, not MSFS: %q", b)
		}
	}
}

// Start with MSFS added for an exe in Downloads or on the Desktop warns in
// a box, which gets tidied up, with the options saved; else a balloon.
func TestToggleMSFSTidied(t *testing.T) {
	t.Parallel()

	installs := exexml.Installs{filepath.Join(t.TempDir(), "exe.xml")}
	exe := `C:\Users\Pilot\Downloads\SkyDemonConnect-v1.2.0\SkyDemonConnect.exe`

	start := &msfsStart{
		exe:      exe,
		installs: func() exexml.Installs { return installs },
		save: func([]string) (savedOptions, error) {
			return savedOptions{Saved: []string{"name=My Sim"}}, nil
		},
		tidied: func() string { return "Downloads" },
		log:    testutil.Log(t),
	}

	told := start.toggle()
	if told.Title != "" || !strings.HasPrefix(told.Text, fmt.Sprintf(tidiedText, "Downloads")) ||
		!strings.Contains(told.Text, `e.g. %LOCALAPPDATA%\Programs\SkyDemonConnect,`) ||
		!strings.HasSuffix(told.Text, "Saved as settings: name=My Sim.") ||
		!told.Warns || installs.State(exe, nil) != exexml.Ours {
		t.Errorf("tidied: %+v", told)
	}

	_ = start.toggle()
	start.tidied = func() string { return "" }

	if told = start.toggle(); told.Title != addedTitle {
		t.Errorf("kept: %+v", told)
	}
}

// The exe is in a folder that gets tidied up when it is in one, also
// below it, as Windows compares paths; not in one named alike.
func TestTidiedFolder(t *testing.T) {
	t.Parallel()

	dirs := []namedDir{
		{name: "Downloads", dir: `C:\Users\Pilot\Downloads`},
		{name: "the Desktop", dir: `C:\Users\Pilot\OneDrive\Desktop`},
		{name: "none", dir: ""},
	}

	for _, tc := range []struct{ exe, want string }{
		{`C:\Users\Pilot\Downloads\SkyDemonConnect.exe`, "Downloads"},
		{`c:\users\pilot\downloads\SkyDemonConnect-v1.2.0\SkyDemonConnect.exe`, "Downloads"},
		{`C:\Users\Pilot\OneDrive\Desktop\SDC\SkyDemonConnect.exe`, "the Desktop"},
		{`C:\Users\Pilot\Downloads2\SkyDemonConnect.exe`, ""},
		{`C:\Users\Pilot\AppData\Local\Programs\SkyDemonConnect\SkyDemonConnect.exe`, ""},
	} {
		if got := tidiedFolder(tc.exe, dirs); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.exe, got, tc.want)
		}
	}
}
