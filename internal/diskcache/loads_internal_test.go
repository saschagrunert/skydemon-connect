package diskcache

import (
	"sync"
	"testing"
	"testing/synctest"
	"time"
)

// busy is how many keys are being loaded or waited for.
func (l *Loads[K]) busy() int {
	l.mu.Lock()
	defer l.mu.Unlock()

	return len(l.loading)
}

// One goroutine at a time loads a key, another key doesn't wait for it,
// and a key's lock is dropped once none holds or waits for it.
func TestLoads(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		var (
			loads                Loads[string]
			wg                   sync.WaitGroup
			counting             sync.Mutex
			inside, atOnce, done int
		)

		count := func() (int, int, int) {
			counting.Lock()
			defer counting.Unlock()

			return inside, atOnce, done
		}

		unlockDE := loads.Lock("DE")

		for range 4 {
			wg.Go(func() {
				defer loads.Lock("DE")()

				counting.Lock()
				inside++
				atOnce = max(atOnce, inside)
				counting.Unlock()

				time.Sleep(time.Second)

				counting.Lock()
				inside--
				done++
				counting.Unlock()
			})
		}

		// All wait for DE, held; FR doesn't.
		synctest.Wait()

		if in, _, _ := count(); in != 0 {
			t.Errorf("%d loading while held", in)
		}

		loads.Lock("FR")()
		unlockDE()
		wg.Wait()

		if _, most, all := count(); most != 1 || all != 4 {
			t.Errorf("%d loading at once, %d done", most, all)
		}

		if got := loads.busy(); got != 0 {
			t.Errorf("%d keys left", got)
		}
	})
}
