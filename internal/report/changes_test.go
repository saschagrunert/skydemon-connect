package report_test

import (
	"context"
	"errors"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/report"
)

// errSame says what errA does.
var errSame = errors.New("a")

// An error that says the same as one before isn't added again.
func TestAppendNew(t *testing.T) {
	t.Parallel()

	var errs []error
	for _, err := range []error{errA, errSame, context.Canceled} {
		errs = report.AppendNew(errs, err)
	}

	if len(errs) != 2 || !errors.Is(errs[0], errA) || !errors.Is(errs[1], context.Canceled) {
		t.Errorf("%v", errs)
	}
}

// A text is another than the last only when it differs.
func TestChanges(t *testing.T) {
	t.Parallel()

	var c report.Changes

	for _, tc := range []struct {
		text string
		want bool
	}{
		{"", false},
		{"offline", true},
		{"offline", false},
		{"refused", true},
		{"", true},
	} {
		if got := c.Changed(tc.text); got != tc.want {
			t.Errorf("%q: %v", tc.text, got)
		}
	}
}
