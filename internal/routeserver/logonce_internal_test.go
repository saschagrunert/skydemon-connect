package routeserver

import (
	"testing"
	"time"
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

			if once.answerChanged("g1000", none, when, 3) {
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
