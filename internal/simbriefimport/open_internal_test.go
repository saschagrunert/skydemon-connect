package simbriefimport

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

const testSkyDemon = `C:\Program Files (x86)\SkyDemon\SkyDemon.exe`

var errTestOpen = errors.New("SE_ERR_ACCESSDENIED")

// openImport is a newTrayImport whose plans open in SkyDemon, with the
// files opened.
func openImport(t *testing.T) (*trayImport, *[]string, *testutil.Buffer) {
	t.Helper()

	imp, out := newTrayImport(t)
	opened := new([]string)
	imp.s.program = func() (string, error) { return testSkyDemon, nil }
	imp.s.openFile = func(path string) error {
		*opened = append(*opened, path)

		return nil
	}

	return imp, opened, out
}

// Open in SkyDemon is offered only where Windows opens routes with
// SkyDemon, which the log tells: not without a program, for which Windows
// would ask, nor with another. A click on the tray's balloon then opens
// the plan, and nothing else.
func TestCanOpen(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		exe  string
		err  error
		want bool
		log  string
	}{
		{testSkyDemon, nil, true, "is offered: " + testSkyDemon},
		{"", errTestOpen, false, "isn't offered: Windows' program for .flightplan files: SE_ERR"},
		{`C:\Windows\notepad.exe`, nil, false, `notepad.exe isn't SkyDemon`},
	} {
		imp, opened, out := openImport(t)
		imp.s.program = func() (string, error) { return tc.exe, tc.err }

		done, err := imp.s.ForEFB(t.Context())
		if err != nil || done.Opens != tc.want || !strings.Contains(out.String(), tc.log) {
			t.Errorf("%q: %+v, %v\n%s", tc.exe, done, err, out)
		}

		imp.run()

		b := imp.balloon()
		if b == nil || (b.Show != nil) != tc.want ||
			strings.Contains(b.Text, clickHint) != tc.want {
			t.Fatalf("%q: %+v", tc.exe, b)
		}

		if tc.want && (b.Show() != nil || !slices.Equal(*opened, []string{imp.file})) {
			t.Errorf("%q: opened %q", tc.exe, *opened)
		}
	}
}

// The tray's box asks whether to open the plan: Yes does, or says why it
// couldn't, No doesn't.
func TestOpenBox(t *testing.T) {
	t.Parallel()

	imp, opened, _ := openImport(t)
	imp.s.served = true
	imp.run()

	if len(imp.asked) != 1 || *opened != nil {
		t.Fatalf("No: asked %q, opened %q", imp.asked, *opened)
	}

	imp.replace = true
	imp.run()

	if !slices.Equal(*opened, []string{imp.file}) || imp.boxed != nil {
		t.Fatalf("Yes: opened %q, boxed %q", *opened, imp.boxed)
	}

	imp.s.openFile = func(string) error { return errTestOpen }
	imp.run()

	if !slices.Equal(imp.boxed, []string{notOpenedText + "true"}) {
		t.Errorf("failed: boxed %q", imp.boxed)
	}
}

// A plan that SkyDemon can open is told in a balloon where that fits it
// with what its click does, but not one with a warning.
func TestOpenTold(t *testing.T) {
	t.Parallel()

	long := strings.Repeat("x", balloon.MaxText-len(clickHint))

	for _, tc := range []struct {
		text  string
		warns bool
		box   bool
	}{
		{"Saved" + openHint, false, false},
		{"Saved" + openHint, true, true},
		{long[1:] + openHint, false, false},
		{long + openHint, false, true},
	} {
		imp, _, _ := openImport(t)

		var asked []string

		imp.s.trayTell(nil, nil, func(text string, _ func(bool, bool)) {
			asked = append(asked, text)
		})(outcome{text: tc.text, box: "box", warns: tc.warns, opens: true})

		if (imp.balloon() == nil) != tc.box ||
			slices.Equal(asked, []string{"box" + openAskText}) != tc.box {
			t.Errorf("%q, warns %v: asked %q", tc.text, tc.warns, asked)
		}
	}
}

// In flight, when SkyDemon would take the focus from MSFS, the tray tells
// of a plan saved as without SkyDemon, and nothing is opened, also by a
// click on what was told before: but not while MSFS loads a flight, at a
// position in the air.
func TestOpenInFlight(t *testing.T) {
	t.Parallel()

	imp, opened, _ := openImport(t)
	imp.s.flight = testFlight(50, 7, false, true)
	imp.run()

	if b := imp.balloon(); b == nil || b.Show != nil || !strings.Contains(b.Text, openHint) {
		t.Errorf("%+v", b)
	}

	_, err := imp.s.OpenEFB(t.Context())
	if err == nil || err.Error() != inFlightText || *opened != nil {
		t.Errorf("opened %q, %v", *opened, err)
	}

	imp.s.flight = testFlight(50, 7, false, false)

	_, err = imp.s.OpenEFB(t.Context())
	if err != nil || len(*opened) != 1 {
		t.Errorf("without a flight: opened %q, %v", *opened, err)
	}

	imp.s.flight = func() (position.Flight, bool) {
		return position.Flight{Sample: position.Sample{Lat: 50, Lon: 7}, Live: true}, true
	}
	imp.run()

	b := imp.balloon()
	if b == nil || b.Show == nil || b.Show() != nil || len(*opened) != 2 {
		t.Errorf("loading a flight: %+v, opened %q", b, *opened)
	}
}

// The EFB app is told that the plan was handed to SkyDemon, or that it
// couldn't be, without the file's path or Windows' error, which the log
// has: nothing is opened where the file isn't there.
func TestOpenEFB(t *testing.T) {
	t.Parallel()

	imp, opened, out := openImport(t)

	_, err := imp.s.OpenEFB(t.Context())
	if err == nil || err.Error() != notOpenedText || *opened != nil {
		t.Errorf("no file: opened %q, %v", *opened, err)
	}

	err = os.WriteFile(imp.file, nil, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	done, err := imp.s.OpenEFB(t.Context())
	if err != nil || done.Text != openedText ||
		!slices.Equal(*opened, []string{imp.file}) ||
		!strings.Contains(out.String(), "simbrief: SimBrief.flightplan handed to "+testSkyDemon) {
		t.Errorf("%+v, %v, opened %q\n%s", done, err, *opened, out)
	}

	imp.s.openFile = func(string) error { return errTestOpen }

	_, err = imp.s.OpenEFB(t.Context())
	if err == nil || err.Error() != notOpenedText || !strings.Contains(out.String(),
		"simbrief: "+simbrief.FileName+" not opened: "+errTestOpen.Error()) {
		t.Errorf("%v\n%s", err, out)
	}
}

// A click on the balloon of a plan that came in by itself opens it, where
// Windows opens routes with SkyDemon.
func TestOpenNew(t *testing.T) {
	t.Parallel()

	for _, skyDemon := range []bool{true, false} {
		synctest.Test(t, func(t *testing.T) {
			a := newAutoSim(t)

			var (
				opened []string
				told   *balloon.Balloon
			)

			a.openFile = func(path string) error {
				opened = append(opened, path)

				return nil
			}
			a.program = func() (string, error) {
				if !skyDemon {
					return "", errTestOpen
				}

				return testSkyDemon, nil
			}
			a.tell = func(b *balloon.Balloon, _ func() bool) { told = b }
			a.makes("1", "EDDK", "EDLN")
			a.run(time.Minute)

			if told == nil || told.Title != newTitle || (told.Show != nil) != skyDemon {
				t.Fatalf("SkyDemon %v: told %+v\n%s", skyDemon, told, a.out)
			}

			want := []string{filepath.Join(a.routes, simbrief.FileName)}
			if skyDemon && (told.Show() != nil || !slices.Equal(opened, want)) {
				t.Errorf("opened %q", opened)
			}
		})
	}
}
