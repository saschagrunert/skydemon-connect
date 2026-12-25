package win

import (
	"errors"
	"os"
	"slices"
	"testing"
	"testing/synctest"
	"time"
)

// A window Windows leaves as it was, and then for good but for the opposite
// call, is put on top all the same, and taken off; one that stays so, or that
// can't be told, is given up after 10 tries, and says why.
func TestKeepOnTop(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		on   bool
		// ignored are how many calls after the opposite one, or the first,
		// Windows ignores; fails is the number of the call that fails.
		ignored, fails int
		calls          []bool
		waits          time.Duration
		err            error
	}{
		{"at once", true, 0, 0, []bool{true}, 0, nil},
		{"off at once", false, 0, 0, []bool{false}, 0, nil},
		{"ignored once", true, 1, 0, []bool{true, false, true}, 20 * time.Millisecond, nil},
		{"off ignored once", false, 1, 0, []bool{false, true, false}, 20 * time.Millisecond, nil},
		{"ignored twice", true, 2, 0, []bool{true, false, true, false, true}, 40 * time.Millisecond, nil},
		{"denied", true, 0, 1, []bool{true}, 0, os.ErrPermission},
		{"denied again", true, 1, 2, []bool{true, false}, 20 * time.Millisecond, os.ErrPermission},
		{
			"for good", true, 1000, 0,
			append(slices.Repeat([]bool{true, false}, 9), true), 180 * time.Millisecond, errStayed,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			synctest.Test(t, func(t *testing.T) {
				var calls []bool

				top, ignored, stuck := !tc.on, tc.ignored, false
				start := time.Now()

				err := keepOnTop(tc.on, func(keep bool) error {
					calls = append(calls, keep)

					switch {
					case len(calls) == tc.fails:
						return os.ErrPermission
					case keep != tc.on:
						stuck = false
					case !stuck && ignored > 0:
						ignored--
						stuck = true
					case !stuck:
						top = keep
					}

					return nil
				}, func() bool { return top })

				if waited := time.Since(
					start,
				); !errors.Is(err, tc.err) || err == nil && top != tc.on ||
					!slices.Equal(calls, tc.calls) ||
					waited != tc.waits {
					t.Errorf("%v, on top %v after %v and %v", err, top, calls, waited)
				}
			})
		})
	}
}
