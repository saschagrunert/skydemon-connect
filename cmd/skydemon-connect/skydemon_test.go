package main

import (
	"io/fs"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
	"github.com/saschagrunert/skydemon-connect/internal/win"
)

// The texts for the EFB app's page, by how SkyDemon was connected.
const (
	xPlaneText = "SkyDemon isn't connected: Go Flying, Connect to X-Plane"
	gdl90Text  = "SkyDemon isn't connected: Go Flying, GDL90 Compatible"
)

// notFlying is the aircraft of a flight that hasn't taken off.
func notFlying() (position.Flight, bool) { return position.Flight{}, true }

// bothPorts are those of this PC while GDL90 is on.
func bothPorts() []uint16 { return []uint16{49002, 4000} }

// A SkyDemon that runs without the port it was seen to listen on is told
// of, with the words of its menu for that port, and nothing else is.
func TestSkyDemonNotConnected(t *testing.T) {
	t.Parallel()

	const seen, seenGDL90 = "49002 SkyDemon.exe", "4000 SkyDemon.exe"

	both := bothPorts()
	idle := []win.UDPProcess{{Name: "SkyDemon.exe", Ports: []uint16{5353}}}
	xPlane := []win.UDPProcess{{Name: "SkyDemon.exe", Ports: both[:1]}}
	updater := []win.UDPProcess{{Name: "SkyDemonUpdate.exe"}}
	others := slices.Concat([]win.UDPProcess{{Name: "Other.exe", Ports: both}}, idle, updater)

	for name, test := range map[string]struct {
		seen  string
		ports []uint16
		run   []win.UDPProcess
		want  string
	}{
		"X-Plane":                   {seen, both, idle, xPlaneText},
		"GDL90":                     {seenGDL90, both, idle, gdl90Text},
		"another program there too": {seen, both, others, xPlaneText},
		"connected as before":       {seen, both, xPlane, ""},
		"never seen to listen":      {"", both, idle, ""},
		"not running":               {seen, both, nil, ""},
		"only its updater runs":     {seen, both, updater, ""},
		"connected the other way":   {seenGDL90, both, xPlane, ""},
		"GDL90 off since":           {seenGDL90, both[:1], idle, ""},
		"the positions go nowhere":  {seen, nil, idle, ""},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			dir := t.TempDir()
			testutil.WriteFile(t, filepath.Join(dir, skyDemonFile), test.seen+"\nas written")

			ports := func() []uint16 { return test.ports }
			w := newSkyDemonWatch(dir, ports, notFlying, testutil.Log(t))
			w.fine = time.Time{}
			w.processes = func() ([]win.UDPProcess, error) {
				if test.ports == nil {
					t.Error("looked for nothing")
				}

				return test.run, nil
			}

			if got := w.notConnected(); got != test.want {
				t.Errorf("told %q, want %q", got, test.want)
			}

			// Written anew only where it changes.
			kept := strings.HasSuffix(testutil.ReadFile(t, dir, skyDemonFile), "as written")
			if kept == (name == "connected the other way") {
				t.Errorf("the file kept: %t", kept)
			}
		})
	}
}

// What was seen of SkyDemon is kept across starts, or, without a folder,
// until the exit; it is looked for every five seconds, told of once it
// hasn't listened for a minute, and the log has a line of each change.
func TestSkyDemonSeen(t *testing.T) {
	t.Parallel()

	off := []win.UDPProcess{{Name: "SkyDemon.exe"}}
	listens := []win.UDPProcess{{Name: "SkyDemon.exe", Ports: []uint16{5353, 49002}}}
	own := []win.UDPProcess{
		{Name: "FlightSimulator2024.exe"}, {Name: "skydemon-connect.exe", Ports: []uint16{49002}},
	}

	for _, dir := range []string{t.TempDir(), ""} {
		synctest.Test(t, func(t *testing.T) {
			var (
				w   *skyDemonWatch
				run []win.UDPProcess
				err error
			)

			l, logs := testutil.Logger()
			start := func() {
				w = newSkyDemonWatch(dir, bothPorts, notFlying, l)
				w.processes = func() ([]win.UDPProcess, error) { return run, err }
			}
			start()

			for _, step := range []struct {
				after time.Duration
				run   []win.UDPProcess
				err   error
				want  string
				log   string
			}{
				{0, own, nil, "", "no SkyDemon runs on this PC; " +
					"skydemon-connect.exe listens on UDP port 49002"},
				{5 * time.Second, off, nil, "", "SkyDemon.exe doesn't listen on UDP port 49002 or 4000, nor is it known to"},
				{5 * time.Second, listens, nil, "", "SkyDemon.exe listens on UDP port 49002"},
				{4 * time.Second, off, nil, "", ""},
				{1 * time.Second, off, nil, "", "SkyDemon.exe doesn't listen on UDP port 49002 or 4000, as it did before"},
				{50 * time.Second, off, nil, "", ""},
				{5 * time.Second, off, nil, xPlaneText, ""},
				{5 * time.Second, off, fs.ErrPermission, "", "can't tell whether SkyDemon listens: permission denied"},
			} {
				time.Sleep(step.after)

				run, err = step.run, step.err
				before := len(logs.String())

				if got := w.notConnected(); got != step.want {
					t.Errorf("told %q, want %q", got, step.want)
				}

				got := strings.TrimPrefix(logs.String()[before:], "skydemon: ")
				if strings.TrimSpace(got) != step.log {
					t.Errorf("log %q, want %q", got, step.log)
				}
			}

			start()

			run, err = off, nil

			if got := w.notConnected(); got != "" {
				t.Errorf("in %q, just started: told %q", dir, got)
			}

			time.Sleep(skyDemonIdle)

			if got := w.notConnected(); (got == xPlaneText) != (dir != "") {
				t.Errorf("in %q, started again: told %q", dir, got)
			}
		})
	}
}

// A SkyDemon the pilot flew without, open or closed, e.g. with one on a
// tablet, is told of no more until it listens again, also after a new
// start; one ended just before the landing is.
func TestSkyDemonFlownWithout(t *testing.T) {
	t.Parallel()

	const minute = time.Minute

	dir := t.TempDir()
	off := []win.UDPProcess{{Name: "SkyDemon.exe"}}
	listens := []win.UDPProcess{{Name: "SkyDemon.exe", Ports: []uint16{49002}}}

	synctest.Test(t, func(t *testing.T) {
		var (
			run    []win.UDPProcess
			flight position.Flight
		)

		l, logs := testutil.Logger()

		start := func() *skyDemonWatch {
			w := newSkyDemonWatch(dir, bothPorts,
				func() (position.Flight, bool) { return flight, true }, l)
			w.processes = func() ([]win.UDPProcess, error) { return run, nil }

			return w
		}
		w := start()

		for _, step := range []struct {
			what  string
			start bool
			after time.Duration
			run   []win.UDPProcess
			air   bool
			want  string
		}{
			{"flies with it", false, minute, listens, true, ""},
			{"ends it on the final", false, minute / 2, off, true, ""},
			{"on the ground", false, minute, off, false, xPlaneText},
			{"takes off without it", false, minute, off, true, ""},
			{"on the ground again", false, minute, off, false, ""},
			{"the next evening", true, minute, off, false, ""},
			{"connects it", false, minute, listens, false, ""},
			{"ends it", false, minute, off, false, xPlaneText},
			{"closes it and takes off", false, minute, nil, true, ""},
			{"flies on", false, minute, nil, true, ""},
			{"opens it on the ground", false, minute, off, false, ""},
			{"a minute later", false, minute, off, false, ""},
		} {
			if step.start {
				w = start()
			}

			time.Sleep(step.after)

			run = step.run
			if step.air {
				flight.AirborneAt = time.Now()
			}

			if got := w.notConnected(); got != step.want {
				t.Errorf("%s: told %q, want %q", step.what, got, step.want)
			}
		}

		if n := strings.Count(logs.String(), "skydemon: flown without SkyDemon:"); n != 2 {
			t.Errorf("logged %d times:\n%s", n, logs)
		}
	})
}
