package throttle_test

import (
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

// The waits double from Min up to Max, and start at Min again once
// reset.
func TestBackoff(t *testing.T) {
	t.Parallel()

	b := throttle.Backoff{Min: time.Second, Max: 5 * time.Second}

	for i, want := range []time.Duration{
		time.Second, 2 * time.Second, 4 * time.Second, 5 * time.Second, 5 * time.Second,
	} {
		if got := b.Next(); got != want {
			t.Errorf("wait %d: %v, want %v", i, got, want)
		}
	}

	b.Reset()

	if got := b.Next(); got != time.Second {
		t.Errorf("after Reset: %v", got)
	}
}
