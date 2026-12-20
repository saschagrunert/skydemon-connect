package simbriefimport

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// A folder where the airframes' or the seen file should be is a file that
// is none, alike for both: noted anew, logged once, not as one that can't
// be read now, so that what is noted is written; that fails, and is kept
// in memory, and is written once it can be, by the next change, also the
// same again, or as the app ends.
func TestAppRecordFolder(t *testing.T) {
	t.Parallel()

	mkdir := func(path string) {
		t.Helper()

		err := os.Mkdir(path, 0o700)
		if err != nil {
			t.Fatal(err)
		}
	}

	logged := func(log string, failed string) bool {
		return strings.Count(log, "noted anew") == 1 && strings.Contains(log, failed) &&
			!strings.Contains(log, "can't be read now")
	}

	t.Run("airframes", func(t *testing.T) {
		t.Parallel()

		dir, pilot := t.TempDir(), sbUser(t, "pilot")
		path := filepath.Join(dir, AirframesFile)
		mkdir(path)

		l, buf := testutil.Logger()
		a := NewAirframes(dir, l)
		a.Note(airframePlan("D-EXXX", "1_1", "C182"), pilot)
		a.Note(airframePlan("D-EYYY", "1_2", "C172"), pilot)

		if got := newest(a, "D-EXXX", pilot); got.ID != "1_1" ||
			!logged(buf.String(), "couldn't note the SimBrief airframe") {
			t.Errorf("folder: %+v, log %q", got, buf.String())
		}

		removeAll(t, path)
		a.Note(airframePlan("D-EYYY", "1_2", "C172"), pilot)

		b := NewAirframes(dir, l)
		if newest(b, "D-EXXX", pilot).ID != "1_1" || newest(b, "D-EYYY", pilot).ID != "1_2" {
			t.Errorf("written: %+v", b.Of("D-EXXX", pilot))
		}
	})

	t.Run("seen", func(t *testing.T) {
		t.Parallel()

		dir := t.TempDir()
		path := filepath.Join(dir, simbriefSeenFile)
		mkdir(path)

		l, buf := testutil.Logger()
		seen := seenPlan{ID: "1", Generated: 1, User: "key"}

		var p seenPlans

		p.note(seen, false, dir, l)

		if last, ok := p.last(dir, l); !ok || last != seen || !p.file.isRead() ||
			!logged(buf.String(), "couldn't note the plan seen last") {
			t.Errorf("folder: %+v, log %q", last, buf.String())
		}

		removeAll(t, path)
		p.flush(dir, l)

		var again seenPlans
		if last, ok := again.last(dir, l); !ok || last != seen {
			t.Errorf("written: %+v", last)
		}
	})
}

// A file another program holds for a moment, as a virus scanner may as
// Windows starts, is read once let go, alike for the airframes and the
// seen file: tried again for about a second, not taken as one that can't
// be read now. Only Windows tells a file held so.
func TestAppRecordHeldForAMoment(t *testing.T) {
	t.Parallel()

	if runtime.GOOS != "windows" {
		t.Skip("only Windows tells a file another program holds")
	}

	dir, l, pilot := t.TempDir(), testutil.Log(t), sbUser(t, "pilot")
	seen := seenPlan{ID: "1", Generated: 1, User: "key"}

	NewAirframes(dir, l).Note(airframePlan("D-EXXX", "1_1", "C182"), pilot)

	var before seenPlans

	before.note(seen, false, dir, l)

	for _, name := range []string{AirframesFile, simbriefSeenFile} {
		time.AfterFunc(300*time.Millisecond, testutil.Hold(t, filepath.Join(dir, name)))
	}

	logger, buf := testutil.Logger()

	if got := newest(NewAirframes(dir, logger), "D-EXXX", pilot); got.ID != "1_1" {
		t.Errorf("airframes: %+v, log %q", got, buf.String())
	}

	var p seenPlans
	if last, ok := p.last(dir, logger); !ok || last != seen || buf.String() != "" {
		t.Errorf("seen: %+v, log %q", last, buf.String())
	}
}

// A file that can't be read is logged by its record's texts while
// another goroutine notes a change, without a race: the log doesn't read
// what is noted.
func TestAppRecordUnreadLogged(t *testing.T) {
	t.Parallel()

	// A file where the folder should be: the record can't be read.
	dir := filepath.Join(t.TempDir(), "file")

	err := os.WriteFile(dir, nil, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	l, _ := testutil.Logger()

	var (
		r  appRecord[seenRecord]
		wg sync.WaitGroup
	)

	wg.Go(func() {
		for i := range 200 {
			r.change(dir, l, func(v *seenRecord) bool {
				v.Sent = append(v.Sent, sentRoute{Opened: int64(i)})

				return true
			})
		}
	})
	wg.Go(func() {
		for range 200 {
			r.unread.Changed("")
			r.readIn(dir, l)
		}
	})
	wg.Wait()
}
