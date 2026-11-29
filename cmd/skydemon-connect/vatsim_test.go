package main

import (
	"errors"
	"log"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/synctest"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

var errTestBrowser = errors.New("no browser")

// The tray's File on VATSIM is off with -no-route, and says why the form
// doesn't open: the routes not ready yet or never, no route saved, no
// browser that opens, just opened.
func TestVATSIMForm(t *testing.T) {
	t.Parallel()

	var opened []string

	v := newVATSIMForm("", log.New(&testutil.Buffer{}, "", 0))

	// The first open fails, the others work.
	v.open = func(u string) error {
		opened = append(opened, u)
		if len(opened) == 1 {
			return errTestBrowser
		}

		return nil
	}

	if v.forTray(true) != nil || v.forTray(false) == nil {
		t.Error("forTray")
	}

	if got, isErr := v.fileNow(); got != vatsimReadyText || isErr {
		t.Errorf("not ready: %q", got)
	}

	dir := t.TempDir()
	v.setServer(routeserver.New(dir, "", log.New(&testutil.Buffer{}, "", 0)))

	if got, isErr := v.fileNow(); got != noVATSIMText+"no route saved yet." || !isErr {
		t.Errorf("no route: %q", got)
	}

	b, err := os.ReadFile("../../internal/flightplan/testdata/Padova - TrevisoS.Angelo.flightplan")
	if err != nil {
		t.Fatal(err)
	}

	err = os.WriteFile(filepath.Join(dir, "Padova - TrevisoS.Angelo.flightplan"), b, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	v.setAirports([]position.Airport{{Ident: "LIPU", Lat: 45.3958, Lon: 11.8478}})

	if got, isErr := v.fileNow(); got != vatsimFailedText || !isErr || len(opened) != 1 ||
		!strings.Contains(opened[0], "%0A-LIPU") {
		t.Errorf("no browser: %q, opened %q", got, opened)
	}

	// Opened, then just opened, by the EFB or here: the tray says so.
	if got, _ := v.fileNow(); got != "" || len(opened) != 2 {
		t.Errorf("opened: %q", got)
	}

	if got, isErr := v.fileNow(); got != vatsimJustText || isErr || len(opened) != 2 {
		t.Errorf("just opened: %q", got)
	}

	// Without SkyDemon's folder, the routes never come.
	none := newVATSIMForm("", log.New(&testutil.Buffer{}, "", 0))
	none.noServer()

	if got, isErr := none.fileNow(); got != noVATSIMText+"SkyDemon's routes not found." || !isErr {
		t.Errorf("no routes: %q", got)
	}
}

// A whole list of the sim's airports is kept for the next start, without
// the sim; a short one isn't, nor is a file that isn't one read.
func TestVATSIMAirportsKept(t *testing.T) {
	t.Parallel()

	cache := filepath.Join(t.TempDir(), "SkyDemonConnect", airportsName)
	whole := make([]position.Airport, wholeAirports)

	for i := range whole {
		whole[i] = position.Airport{Ident: "EDDP", Lat: 51.4239, Lon: 12.2364}
	}

	var out testutil.Buffer

	v := newVATSIMForm(cache, log.New(&out, "", 0))
	v.setAirports(whole[:10])

	_, err := os.Stat(cache)
	if !errors.Is(err, os.ErrNotExist) {
		t.Errorf("short list kept: %v", err)
	}

	v.setAirports(whole)

	next := newVATSIMForm(cache, log.New(&out, "", 0))
	if a := next.currentAirports(); len(a) != wholeAirports || a[0] != whole[0] {
		t.Errorf("read %d airports, log:\n%s", len(a), out.String())
	}

	// A short list of the sim's, as in its main menu, doesn't replace the
	// kept one, neither before nor after it was read; a whole one does.
	next.setAirports(whole[:1])

	if a := next.currentAirports(); len(a) != wholeAirports {
		t.Errorf("%d airports after a short list", len(a))
	}

	menu := newVATSIMForm(cache, log.New(&out, "", 0))
	menu.setAirports(whole[:1])

	if a := menu.currentAirports(); len(a) != wholeAirports {
		t.Errorf("%d airports, the short list first", len(a))
	}

	other := make([]position.Airport, wholeAirports)
	for i := range other {
		other[i] = position.Airport{Ident: "LKKV", Lat: 50.2030, Lon: 12.9150}
	}

	next.setAirports(other)

	if a := next.currentAirports(); len(a) != wholeAirports || a[0] != other[0] {
		t.Errorf("the sim's whole list didn't win: %v", a[0])
	}

	err = os.WriteFile(cache, []byte("not gzip"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	broken := newVATSIMForm(cache, log.New(&out, "", 0))
	if a := broken.currentAirports(); a != nil ||
		!strings.Contains(out.String(), "airports for VATSIM") {
		t.Errorf("read %v, log:\n%s", a, out.String())
	}

	// Without a file, nothing, quietly.
	gone := newVATSIMForm(filepath.Join(t.TempDir(), airportsName), log.New(&out, "", 0))
	if a := gone.currentAirports(); a != nil {
		t.Errorf("read %v", a)
	}
}

// dottedError ends in a full stop, as Windows' messages do.
type dottedError struct{}

func (dottedError) Error() string { return "The system cannot find the file specified." }

func TestSentence(t *testing.T) {
	t.Parallel()

	if got := sentence(dottedError{}); got != "The system cannot find the file specified." {
		t.Errorf("sentence %q", got)
	}

	if got := sentence(errTestBrowser); got != "no browser." {
		t.Errorf("sentence %q", got)
	}
}

// Closing waits for a form being opened from the tray, and opens none
// after: nothing runs once the app stopped.
func TestVATSIMFormClose(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		v := newVATSIMForm("", testutil.Log(t))
		told := make(chan string, 2)
		report := func(text string, _ bool) { told <- text }

		v.file(report)
		v.close()

		if len(told) != 1 || <-told != vatsimReadyText {
			t.Error("closed before the form was done")
		}

		v.file(report)
		synctest.Wait()

		if len(told) != 0 {
			t.Errorf("filed once closed: %q", <-told)
		}
	})
}
