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

// A folder where the airframes' file should be is a file that is none:
// noted anew, logged once, not as one that can't be read now, so that
// what is noted is written; that fails, and is kept in memory, and is
// written once it can be, by the next change, also the same again.
func TestAirframesFileFolder(t *testing.T) {
	t.Parallel()

	dir, pilot := t.TempDir(), sbUser(t, "pilot")
	path := filepath.Join(dir, AirframesFile)

	err := os.Mkdir(path, 0o700)
	if err != nil {
		t.Fatal(err)
	}

	l, buf := testutil.Logger()
	a := NewAirframes(dir, l)
	a.Note(airframePlan("D-EXXX", "1_1", "C182"), pilot)
	a.Note(airframePlan("D-EYYY", "1_2", "C172"), pilot)

	if got := newest(a, "D-EXXX", pilot); got.ID != "1_1" ||
		strings.Count(buf.String(), "noted anew") != 1 ||
		!strings.Contains(buf.String(), "couldn't note the SimBrief airframe") ||
		strings.Contains(buf.String(), "can't be read now") {
		t.Errorf("folder: %+v, log %q", got, buf.String())
	}

	removeAll(t, path)
	a.Note(airframePlan("D-EYYY", "1_2", "C172"), pilot)

	b := NewAirframes(dir, l)
	if newest(b, "D-EXXX", pilot).ID != "1_1" || newest(b, "D-EYYY", pilot).ID != "1_2" {
		t.Errorf("written: %+v", b.Of("D-EXXX", pilot))
	}
}

// A file another program holds for a moment, as a virus scanner may as
// Windows starts, is read once let go: tried again for about a second,
// not taken as one that can't be read now. Only Windows tells a file held
// so.
func TestAirframesFileHeldForAMoment(t *testing.T) {
	t.Parallel()

	if runtime.GOOS != "windows" {
		t.Skip("only Windows tells a file another program holds")
	}

	dir, l, pilot := t.TempDir(), testutil.Log(t), sbUser(t, "pilot")
	NewAirframes(dir, l).Note(airframePlan("D-EXXX", "1_1", "C182"), pilot)

	time.AfterFunc(300*time.Millisecond, testutil.Hold(t, filepath.Join(dir, AirframesFile)))

	logger, buf := testutil.Logger()

	if got := newest(NewAirframes(dir, logger), "D-EXXX", pilot); got.ID != "1_1" ||
		buf.String() != "" {
		t.Errorf("%+v, log %q", got, buf.String())
	}
}

// A file that can't be read is logged while another goroutine notes a
// change, without a race.
func TestAirframesFileUnreadLogged(t *testing.T) {
	t.Parallel()

	// A file where the folder should be: the record can't be read.
	dir := filepath.Join(t.TempDir(), "file")

	err := os.WriteFile(dir, nil, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	l, _ := testutil.Logger()

	var (
		r  airframesFile
		wg sync.WaitGroup
	)

	wg.Go(func() {
		for range 200 {
			r.change(dir, l, func(v *airframesRecord) bool {
				v.Airframes = append(v.Airframes, knownAirframe{})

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
