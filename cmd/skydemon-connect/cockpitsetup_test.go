package main

import (
	"errors"
	"log"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

// The cockpit set-up is on by default, without the file or a folder, and
// off only by the file's first line, or while the file can't be read,
// logged.
func TestCockpitSetupOn(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, text string
		want       bool
	}{
		{"off", "off\n", false},
		{"off after a blank line", "\n  off  \r\n", false},
		{"on", "on\n", true},
		{"anything else", "Off please\n", true},
		{"empty", "", true},
	} {
		dir := t.TempDir()

		err := os.WriteFile(filepath.Join(dir, cockpitSetupFile), []byte(tc.text), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		l, _ := testutil.Logger()
		if got := newCockpitSetup(dir, l).On(); got != tc.want {
			t.Errorf("%s: %v", tc.name, got)
		}
	}

	l, _ := testutil.Logger()
	if !newCockpitSetup(t.TempDir(), l).On() || !newCockpitSetup("", l).On() {
		t.Error("not on without the file or a folder")
	}

	// A folder in the file's place can't be read: off meanwhile, logged
	// once, and read again until it can be.
	dir := t.TempDir()
	path := filepath.Join(dir, cockpitSetupFile)

	err := os.Mkdir(path, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	l, out := testutil.Logger()
	c := newCockpitSetup(dir, l)

	first := c.On()
	if first || c.On() ||
		strings.Count(out.String(), "the cockpit set-up off until it can be read") != 1 {
		t.Errorf("unreadable: logged %q", out.String())
	}

	err = os.Remove(path)
	if err == nil {
		err = os.WriteFile(path, []byte("on\n"), 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	if !c.On() {
		t.Error("not read again once it could be")
	}
}

// What the file says, or that it is missing, is read once, before the
// first answer to the plugins: a change by hand meanwhile applies from
// the next start.
func TestCockpitSetupReadOnce(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, text, later string
		want              bool
	}{
		{"off", "off\n", "on\n", false},
		{"missing", "", "off\n", true},
	} {
		dir := t.TempDir()
		path := filepath.Join(dir, cockpitSetupFile)

		if tc.text != "" {
			err := os.WriteFile(path, []byte(tc.text), 0o600)
			if err != nil {
				t.Fatal(err)
			}
		}

		l, _ := testutil.Logger()
		c := newCockpitSetup(dir, l)

		err := os.WriteFile(path, []byte(tc.later), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		if c.On() != tc.want {
			t.Errorf("%s: %v", tc.name, c.On())
		}
	}
}

// A save that takes long doesn't hold up On, which the route server asks
// with each answer; a turn asked meanwhile waits for it, and then
// compares with what it saved, so that the last asked goes.
func TestCockpitSetupSavedAside(t *testing.T) {
	t.Parallel()

	l, _ := testutil.Logger()
	c := newCockpitSetup(t.TempDir(), l)
	writing, release := make(chan string, 2), make(chan struct{})
	c.write = func(dir, name, text string) error {
		writing <- text

		<-release

		return userfolders.WriteAppFile(dir, name, text)
	}

	saved := make(chan error, 2)
	turn := func(on bool) {
		_, err := c.SetOn(on)

		saved <- err
	}

	go turn(false)

	if text := <-writing; text != "off\n" || !c.On() {
		t.Errorf("writing %q, on %v before it was saved", text, c.On())
	}

	go turn(true)

	release <- struct{}{}

	err := <-saved
	if err != nil {
		t.Fatal(err)
	}

	if text := <-writing; text != "on\n" {
		t.Errorf("then writing %q", text)
	}

	close(release)

	err = <-saved
	if err != nil || !c.On() {
		t.Errorf("saved: %v, on %v", err, c.On())
	}
}

// Turned off and on, it is saved for the next start, and logged; read
// once, a change by hand meanwhile applies from the next start.
func TestCockpitSetupSaved(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	l, out := testutil.Logger()
	c := newCockpitSetup(dir, l)

	for _, step := range []struct{ want, changed bool }{
		{false, true}, {false, false}, {true, true}, {false, true},
	} {
		changed, err := c.SetOn(step.want)
		if err != nil {
			t.Fatal(err)
		}

		if changed != step.changed || c.On() != step.want ||
			newCockpitSetup(dir, l).On() != step.want {
			t.Errorf("%v: changed %v, not saved", step.want, changed)
		}
	}

	if n := strings.Count(out.String(), "saved the cockpit set-up off"); n != 2 {
		t.Errorf("logged %d saves off: %q", n, out.String())
	}

	if !strings.Contains(out.String(), "saved the cockpit set-up off") ||
		!strings.Contains(out.String(), "saved the cockpit set-up on") {
		t.Errorf("logged %q", out.String())
	}

	err := os.WriteFile(filepath.Join(dir, cockpitSetupFile), []byte("on\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	if c.On() {
		t.Error("read again")
	}
}

// The fuel and payload in the set-up are kept alike, in a file of their
// own: turning them off leaves the set-up on, and while the file can't be
// read they are off, as the set-up is.
func TestCockpitLoadsKeptApart(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	l, out := testutil.Logger()

	loads := newCockpitLoads(dir, l)
	if !loads.On() {
		t.Error("not on by default")
	}

	changed, err := loads.SetOn(false)
	if err != nil || !changed || loads.On() || newCockpitLoads(dir, l).On() ||
		!newCockpitSetup(dir, l).On() {
		t.Errorf("turned off: changed %v, %v", changed, err)
	}

	b, err := os.ReadFile(filepath.Join(dir, cockpitLoadsFile))
	if err != nil || string(b) != "off\n" ||
		!strings.Contains(out.String(), "saved the set-up's fuel and payload off") {
		t.Errorf("file %q, %v, logged %q", b, err, out.String())
	}

	held := t.TempDir()

	err = os.Mkdir(filepath.Join(held, cockpitLoadsFile), 0o700)
	if err != nil {
		t.Fatal(err)
	}

	if newCockpitLoads(held, l).On() || !newCockpitSetup(held, l).On() ||
		!strings.Contains(out.String(), "the set-up's fuel and payload off until it can be read") {
		t.Errorf("unreadable: logged %q", out.String())
	}
}

// The next frequency on standby, the heading bug and course, and the fuel at
// a stop are kept alike, each apart from the rest.
func TestCockpitOthersKeptApart(t *testing.T) {
	t.Parallel()

	for _, test := range []struct {
		name, file, what string
		of               func(string, *log.Logger) *cockpitSetup
		rest             func(string, *log.Logger) *cockpitSetup
	}{
		{"next", cockpitNextFile, "the next frequency on standby", newCockpitNext, newCockpitBug},
		{"bug", cockpitBugFile, "the heading bug and course", newCockpitBug, newCockpitNext},
		{"refuel", cockpitRefuelFile, "refuel at stops", newCockpitRefuel, newCockpitBug},
	} {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()

			dir := t.TempDir()
			l, out := testutil.Logger()

			c := test.of(dir, l)
			if !c.On() {
				t.Error("not on by default")
			}

			changed, err := c.SetOn(false)
			if err != nil || !changed || test.of(dir, l).On() || !test.rest(dir, l).On() ||
				!newCockpitSetup(dir, l).On() || !newCockpitLoads(dir, l).On() {
				t.Errorf("turned off: changed %v, %v", changed, err)
			}

			b, err := os.ReadFile(filepath.Join(dir, test.file))
			if err != nil || string(b) != "off\n" ||
				!strings.Contains(out.String(), "saved "+test.what+" off") {
				t.Errorf("file %q, %v, logged %q", b, err, out.String())
			}
		})
	}
}

// Without a folder, or where the file can't be written, it isn't saved,
// and stays as it was; the error names no full path, and the log says
// why.
func TestCockpitSetupNotSaved(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()

	_, err := newCockpitSetup("", l).SetOn(false)
	if !errors.Is(err, errNoAppDir) {
		t.Errorf("without a folder: %v", err)
	}

	// A file in the folder's place, once the switch was read as on.
	file := filepath.Join(t.TempDir(), "file")
	c := newCockpitSetup(file, l)

	err = os.WriteFile(file, nil, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	_, err = c.SetOn(false)
	if !errors.Is(err, errSetupNotSaved) || strings.Contains(err.Error(), file) || !c.On() {
		t.Errorf("not written: %v, on %v", err, c.On())
	}

	if !strings.Contains(out.String(), "the cockpit set-up not saved off: ") {
		t.Errorf("logged %q", out.String())
	}
}

// Made while another program has the file open for a moment, it is read
// once that lets go, so that the first answer to the plugins has it.
func TestCockpitSetupFirstReadWaits(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	c := keptIn(t.TempDir(), cockpitSetupFile, "the cockpit set-up", l, readHeld,
		func(string) (string, error) { return "on\n", nil })

	if !c.On() || out.String() != "" {
		t.Errorf("on %v, logged %q", c.On(), out.String())
	}
}

// errHeld is a read of a file another program has open.
var errHeld = errors.New("held by another program")

// readHeld is a read that finds the file held.
func readHeld(string) (string, error) { return "", errHeld }

// heldSetup is a cockpit set-up of dir whose file couldn't be read yet:
// On's read finds it held, a turn's reads it with waiting.
func heldSetup(
	t *testing.T, dir string, waiting func(string) (string, error),
) *cockpitSetup {
	t.Helper()

	c := keptIn(dir, cockpitSetupFile, "the cockpit set-up", testutil.Log(t), readHeld, readHeld)
	c.readWaiting = waiting

	return c
}

// Turned off while the file, which says on, couldn't be read yet, as
// another program had it open as On asked, it is read again, waiting, and
// saved off; one that still can't be read is saved as asked.
func TestCockpitSetupTurnedWhileHeld(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name    string
		waiting func(string) (string, error)
	}{
		{"read once it lets go", userfolders.ReadAppFile},
		{"held for longer", readHeld},
	} {
		dir := t.TempDir()
		path := filepath.Join(dir, cockpitSetupFile)

		err := os.WriteFile(path, []byte("on\n"), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		c := heldSetup(t, dir, tc.waiting)

		if c.On() {
			t.Fatalf("%s: on though the file couldn't be read", tc.name)
		}

		changed, err := c.SetOn(false)

		b, readErr := os.ReadFile(path)
		if err != nil || readErr != nil || !changed || string(b) != "off\n" || c.On() {
			t.Errorf("%s: changed %v, %v, file %q, %v", tc.name, changed, err, b, readErr)
		}
	}
}

// Turned on while the file, which says on already, couldn't be read yet,
// nothing is saved, and what the turn read stays: On, asked as the file
// is held again, answers on.
func TestCockpitSetupTurnKeepsRead(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	err := os.WriteFile(filepath.Join(dir, cockpitSetupFile), []byte("on\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	c := heldSetup(t, dir, userfolders.ReadAppFile)

	changed, err := c.SetOn(true)
	if err != nil || changed || !c.On() {
		t.Errorf("changed %v, %v, on %v", changed, err, c.On())
	}
}
