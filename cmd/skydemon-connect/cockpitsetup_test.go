package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

// The cockpit set-up is on by default, without the file or a folder, and
// off only by the file's first line; a file that can't be read leaves it
// on, logged.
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

	// A folder in the file's place can't be read: on meanwhile, logged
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
	if !first || !c.On() ||
		strings.Count(out.String(), "until it can be read") != 1 {
		t.Errorf("unreadable: logged %q", out.String())
	}

	err = os.Remove(path)
	if err == nil {
		err = os.WriteFile(path, []byte("off\n"), 0o600)
	}

	if err != nil {
		t.Fatal(err)
	}

	if c.On() {
		t.Error("not read again once it could be")
	}
}

// What the file says, or that it is missing, is read once: a change by
// hand meanwhile applies from the next start.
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
		first := c.On()

		err := os.WriteFile(path, []byte(tc.later), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		if first != tc.want || c.On() != tc.want {
			t.Errorf("%s: %v, then %v", tc.name, first, c.On())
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

	// A file in the folder's place.
	file := filepath.Join(t.TempDir(), "file")

	err = os.WriteFile(file, nil, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	c := newCockpitSetup(file, l)

	_, err = c.SetOn(false)
	if !errors.Is(err, errSetupNotSaved) || strings.Contains(err.Error(), file) || !c.On() {
		t.Errorf("not written: %v, on %v", err, c.On())
	}

	if !strings.Contains(out.String(), "the cockpit set-up not saved off: ") {
		t.Errorf("logged %q", out.String())
	}
}

// errHeld is a read of a file another program has open.
var errHeld = errors.New("held by another program")

// Turned on while the file, which says off, couldn't be read yet, as
// another program had it open as On asked, it is read again, waiting, and
// saved on; one that still can't be read is saved as asked.
func TestCockpitSetupTurnedWhileHeld(t *testing.T) {
	t.Parallel()

	held := func(string) (string, error) { return "", errHeld }

	for _, tc := range []struct {
		name    string
		waiting func(string) (string, error)
	}{
		{"read once it lets go", userfolders.ReadAppFile},
		{"held for longer", held},
	} {
		dir := t.TempDir()
		path := filepath.Join(dir, cockpitSetupFile)

		err := os.WriteFile(path, []byte("off\n"), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		l, _ := testutil.Logger()
		c := newCockpitSetup(dir, l)
		c.readNow, c.readWaiting = held, tc.waiting

		if !c.On() {
			t.Fatalf("%s: off though the file couldn't be read", tc.name)
		}

		changed, err := c.SetOn(true)

		b, readErr := os.ReadFile(path)
		if err != nil || readErr != nil || !changed || string(b) != "on\n" || !c.On() {
			t.Errorf("%s: changed %v, %v, file %q, %v", tc.name, changed, err, b, readErr)
		}
	}
}

// Turned off while the file, which says off already, couldn't be read
// yet, nothing is saved, and what the turn read stays: On, asked as the
// file is held again, answers off.
func TestCockpitSetupTurnKeepsRead(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	err := os.WriteFile(filepath.Join(dir, cockpitSetupFile), []byte("off\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	l, _ := testutil.Logger()
	c := newCockpitSetup(dir, l)
	c.readNow = func(string) (string, error) { return "", errHeld }

	changed, err := c.SetOn(false)
	if err != nil || changed || c.On() {
		t.Errorf("changed %v, %v, on %v", changed, err, c.On())
	}
}
