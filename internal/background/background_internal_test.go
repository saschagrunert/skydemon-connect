package background

import (
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// Once closed, RunNow runs nothing; before, Close waits for what it runs.
func TestBackgroundRunNow(t *testing.T) {
	t.Parallel()

	var b Work

	ran := false
	if !b.RunNow(func() { ran = true }) || !ran {
		t.Error("not run")
	}

	b.Close()

	if b.RunNow(func() { t.Error("run once closed") }) {
		t.Error("ran once closed")
	}
}

// WaitFor waits endWait at most once ending is closed, but not
// longer than it was to wait anyway.
func TestWaitForEnding(t *testing.T) {
	t.Parallel()

	const endWait = 3 * time.Second

	for _, tc := range []struct {
		wait, endAfter, want time.Duration
	}{
		{wait: 10 * time.Second, endAfter: time.Second, want: time.Second + endWait},
		{wait: 10 * time.Second, endAfter: 8 * time.Second, want: 10 * time.Second},
		{wait: 2 * time.Second, endAfter: 0, want: 2 * time.Second},
	} {
		synctest.Test(t, func(t *testing.T) {
			var work sync.WaitGroup

			stuck := make(chan struct{})
			defer close(stuck)

			work.Go(func() { <-stuck })

			ending := make(chan struct{})

			time.AfterFunc(tc.endAfter, func() { close(ending) })

			start := time.Now()

			WaitFor(&work, tc.wait, endWait, ending, "work", testutil.Log(t))

			if took := time.Since(start); took != tc.want {
				t.Errorf("wait %v, ending after %v: took %v, want %v",
					tc.wait, tc.endAfter, took, tc.want)
			}
		})
	}
}

// Gone waits for MSFS to close, but not forever.
func TestGone(t *testing.T) {
	t.Parallel()

	calls := 0
	closing := func() bool {
		calls++

		return calls < 3
	}

	if !Gone(closing, time.Second, time.Millisecond, nil) || calls != 3 {
		t.Errorf("closing: %d calls", calls)
	}

	if Gone(func() bool { return true }, 5*time.Millisecond, time.Millisecond, nil) {
		t.Error("still running, yet gone")
	}
}
