package main

import (
	"errors"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

var errTestClipboard = errors.New("another program is using the clipboard")

// The tray's Copy ICAO flight plan says why there is none, or why it
// couldn't copy, and copies the route's ICAO message, telling what it
// can't hold and what SkyDemon doesn't tell.
func TestCopyICAOPlan(t *testing.T) {
	t.Parallel()

	l, logs := testutil.Logger()
	v := testLink(l)

	var copied string

	fail := true
	v.copyText = func(text string) error {
		if fail {
			return errTestClipboard
		}

		copied = text

		return nil
	}

	if got, isErr := v.copyICAOPlan(0, ""); got != formsReadyText || isErr {
		t.Errorf("not ready: %q", got)
	}

	routes := t.TempDir()
	serveForms(v, &routeserver.Config{Dir: routes, Log: l})

	if got, isErr := v.copyICAOPlan(0, ""); got != "No ICAO flight plan: no route saved yet." ||
		!isErr {
		t.Errorf("no route: %q", got)
	}

	saved := time.Now().Add(-time.Hour)
	save := func(name string) {
		saved = saved.Add(time.Minute)
		testutil.CopyFile(t, "../../internal/flightplan/testdata/"+name,
			filepath.Join(routes, name), saved)
	}

	save("LeipzigHalle - Karlovy Vary.flightplan")
	v.airports.set([]position.Airport{
		{Ident: "EDDP", Lat: 51.4239, Lon: 12.2364}, {Ident: "LKKV", Lat: 50.2030, Lon: 12.9150},
	})

	if got, isErr := v.copyICAOPlan(0, ""); got != "Couldn't copy the ICAO flight plan: "+
		"another program is using the clipboard." || !isErr || copied != "" {
		t.Errorf("no clipboard: %q, copied %q", got, copied)
	}

	fail = false

	got, isErr := v.copyICAOPlan(0, "")
	if isErr || !regexp.MustCompile(`^Copied the ICAO flight plan of DEXXX, EDDP to LKKV, `+
		`off blocks at \d\d:\d\dZ\. Paste it on your network's site, check it and file it there\. `+
		`It holds neither the persons on board nor the endurance \(09:43\): type them in there\.$`).
		MatchString(got) {
		t.Errorf("told %q", got)
	}

	if !regexp.MustCompile(`^\(FPL-DEXXX-VG\r\n-DA40/L-SDGLOVY/S\r\n-EDDP\d{4}\r\n` +
		`-N0108VFR DCT 5122N01156E DCT 5059N01230E DCT 5045N01250E DCT 5039N01308E\r\n` +
		`-LKKV00[1-9]\d\r\n-DOF/\d{6} REG/DEXXX\)$`).MatchString(copied) {
		t.Errorf("copied %q", copied)
	}

	if !strings.Contains(logs.String(), "route: ICAO flight plan copied, EDDP to LKKV") {
		t.Errorf("log %q", logs.String())
	}

	// A route whose aircraft isn't found: what the message makes up.
	save("Padova - TrevisoS.Angelo.flightplan")

	got, isErr = v.copyICAOPlan(0, "")
	if isErr || !strings.Contains(got, " SkyDemon doesn't tell the aircraft type (ZZZZ), "+
		"wake category (L), equipment (N), speed (N0000) and flight time (0000): "+
		"correct what stands in for it there. It holds neither the persons on board nor "+
		"the endurance: type them in there.") {
		t.Errorf("unknown aircraft: %q", got)
	}

	if got, isErr := v.copyICAOPlan(9, ""); !strings.HasPrefix(got,
		"No ICAO flight plan: route 9: ") || !isErr {
		t.Errorf("no such route: %q", got)
	}
}

// The tray's item is off with -no-route, else copies in the background and
// tells the tray's report.
func TestCopyForTray(t *testing.T) {
	t.Parallel()

	v := testLink(testutil.Log(t))
	if v.copyForTray(true) != nil {
		t.Error("on with -no-route")
	}

	told := make(chan string, 1)

	v.copyForTray(false)(0, "", func(text string, _ bool) { told <- text })

	if got := <-told; got != formsReadyText {
		t.Errorf("told %q", got)
	}
}
