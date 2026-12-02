//go:build windows

package win

import (
	"fmt"
	"syscall"
	"testing"
)

// An MSFS whose token can't be opened, as one elevated can't from a
// process that isn't, counts as elevated; one that ended doesn't.
func TestElevatedOrDenied(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		elevated bool
		err      error
		want     bool
	}{
		{true, nil, true},
		{false, nil, false},
		{false, fmt.Errorf("open process token: %w", syscall.ERROR_ACCESS_DENIED), true},
		{false, fmt.Errorf("open process 4: %w", syscall.Errno(87)), false}, // ERROR_INVALID_PARAMETER
	} {
		if got := elevatedOrDenied(tc.elevated, tc.err); got != tc.want {
			t.Errorf("elevatedOrDenied(%v, %v) = %v, want %v", tc.elevated, tc.err, got, tc.want)
		}
	}
}
