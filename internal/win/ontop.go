package win

import (
	"errors"
	"time"
)

const (
	// onTopTries is how often keepOnTop tries at most, and onTopPause how
	// long it waits before the next try.
	onTopTries = 10
	onTopPause = 20 * time.Millisecond
)

// errStayed is a window neither kept on top nor taken off, though Windows
// took the call.
var errStayed = errors.New("the window stayed as it was")

// keepOnTop has set keep a window on top of the others, or no longer, until
// onTop, which reports whether it is, tells so. While other windows are created,
// Windows may take the call and leave the window as it was, as tests of this
// package showed, though not yet with a browser's. It then mostly ignores
// that call from then on, unless the opposite one comes before it.
func keepOnTop(keep bool, set func(on bool) error, onTop func() bool) error {
	for try := range onTopTries {
		if try > 0 {
			time.Sleep(onTopPause)

			err := set(!keep)
			if err != nil {
				return err
			}
		}

		err := set(keep)
		if err != nil {
			return err
		}

		if onTop() == keep {
			return nil
		}
	}

	return errStayed
}
