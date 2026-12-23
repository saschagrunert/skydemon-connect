package routeserver

import (
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// The changes of a client's answer are logged up to maxLogged within
// setupLogWindow: a copy that runs for days logs them again after it.
func TestAnswerChangedHourly(t *testing.T) {
	t.Parallel()

	once := &logOnce{answered: map[string]string{}}
	start := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	logged := func(when time.Time, n int) int {
		count := 0

		for i := range n {
			none := ""
			if i%2 == 0 {
				none = "no route saved yet"
			}

			if logIt, _ := once.answerChanged("g1000", none, false, when, 3); logIt {
				count++
			}
		}

		return count
	}

	if n := logged(start, 10); n != 3 {
		t.Errorf("first hour: %d logged, want 3", n)
	}

	if n := logged(start.Add(setupLogWindow-time.Second), 4); n != 0 {
		t.Errorf("still within the hour: %d logged, want 0", n)
	}

	if n := logged(start.Add(setupLogWindow), 4); n != 3 {
		t.Errorf("an hour on: %d logged, want 3", n)
	}
}

// Past maxAnswerChanges within setupLogWindow, the log says once that the
// plugins' answers aren't logged again until when; after the hour they
// are, and so is the line.
func TestAnswerChangesCapped(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	s := New(&Config{Log: l})

	for i := range maxAnswerChanges + 2 {
		s.logAnswer("the G1000", &shown{reason: []string{"none saved yet", "can't be read"}[i%2]})
	}

	const capped = "route: the plugins' answers changed 40 times within an hour: " +
		"not logged again until "

	if n, c := strings.Count(out.String(), "route: no route for the G1000: "),
		strings.Count(out.String(), capped); n != maxAnswerChanges || c != 1 {
		t.Errorf("%d logged, the cap %d times:\n%s", n, c, out.String())
	}

	once := &logOnce{answered: map[string]string{}}
	start := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	capsTold, changes := 0, 0

	for _, hour := range []time.Time{start, start.Add(setupLogWindow)} {
		for i := range 5 {
			changes++

			logIt, until := once.answerChanged("g1000", []string{"a", "b"}[changes%2], false, hour,
				3)
			if logIt != (i < 3) || until.IsZero() != (i != 3) ||
				!until.IsZero() && !until.Equal(hour.Add(setupLogWindow)) {
				t.Errorf("%s, change %d: %t until %s", hour.Format(time.TimeOnly), i, logIt, until)
			}

			if !until.IsZero() {
				capsTold++
			}
		}
	}

	if capsTold != 2 {
		t.Errorf("the cap told %d times", capsTold)
	}
}

// A change past the cap isn't noted as logged: the answer at the end of
// the spell, if another than the one logged last, is logged then.
func TestAnswerAfterCap(t *testing.T) {
	t.Parallel()

	once := &logOnce{answered: map[string]string{}}
	start := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)

	for i, none := range []string{"a", "", "a", ""} {
		if logIt, _ := once.answerChanged("g1000", none, false, start, 3); logIt != (i < 3) {
			t.Errorf("change %d: %t", i, logIt)
		}
	}

	// The route the G1000 got last, not logged within the hour, is once
	// it is over.
	if logIt, _ := once.answerChanged("g1000", "", false, start.Add(time.Minute), 3); logIt {
		t.Error("logged within the hour")
	}

	if logIt, _ := once.answerChanged("g1000", "", false, start.Add(setupLogWindow), 3); !logIt {
		t.Error("not logged after the hour")
	}
}

// Past maxEFBPauses within setupLogWindow, the log says once that the
// EFB's pauses aren't logged again until when; after the hour they are.
func TestEFBPausesCapped(t *testing.T) {
	t.Parallel()

	l, out := testutil.Logger()
	s := New(&Config{Log: l})
	start := time.Now()

	pause := func(at time.Time) {
		s.checkEFB(at.Add(efbQuietFor + time.Second))
		s.once.efbAsked(at.Add(efbQuietFor+2*time.Second), efbQuietFor, maxEFBPauses)
	}

	s.once.efbAsked(start, efbQuietFor, maxEFBPauses)

	for i := range maxEFBPauses + 2 {
		pause(start.Add(time.Duration(i) * time.Minute))
	}

	const capped = "route: the EFB's pauses changed 40 times within an hour: " +
		"not logged again until "

	if n, c := strings.Count(out.String(), "route: the EFB hasn't asked for the route"),
		strings.Count(out.String(), capped); n != maxEFBPauses || c != 1 {
		t.Errorf("%d logged, the cap %d times:\n%s", n, c, out.String())
	}

	pause(start.Add(setupLogWindow + time.Hour))

	if n := strings.Count(out.String(), "route: the EFB hasn't asked for the route"); n !=
		maxEFBPauses+1 {
		t.Errorf("after the hour: %d logged", n)
	}

	// The EFB's asking again takes from the same count, here of one.
	const quietFor = time.Minute

	once := &logOnce{}
	once.efbAsked(start, quietFor, 1)

	if _, again, until := once.efbAsked(start.Add(quietFor), quietFor, 1); !again ||
		!until.IsZero() {
		t.Errorf("first: %t until %s", again, until)
	}

	if _, again, until := once.efbAsked(start.Add(2*quietFor), quietFor, 1); again ||
		until.IsZero() {
		t.Errorf("past the cap: %t until %s", again, until)
	}

	if _, quiet, until := once.efbQuiet(start.Add(3*quietFor), quietFor, 1); quiet ||
		!until.IsZero() || once.efbSilent {
		t.Errorf("quiet past the cap: %t until %s, silent %t", quiet, until, once.efbSilent)
	}
}
