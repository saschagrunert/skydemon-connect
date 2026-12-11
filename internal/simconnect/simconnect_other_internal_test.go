//go:build !windows || !amd64

package simconnect

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// Where SimConnect can't be used, Run reports so and waits, like the
// Windows Run, until ctx is done.
func TestRunUnsupported(t *testing.T) {
	t.Parallel()

	var failed []error

	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()

	h := Handlers{
		Update: func(position.Sample) { t.Error("an update") },
		Live:   func(bool) { t.Error("live") },
		Ended:  func() { t.Error("ended") },
		Failed: func(err error) {
			failed = append(failed, err)

			cancel()
		},
	}

	Run(ctx, testutil.Log(t), h)

	if len(failed) != 1 || !errors.Is(failed[0], errUnsupported) {
		t.Errorf("failed %v", failed)
	}
}

// Windows of another architecture asks for the amd64 build; elsewhere,
// the demo.
func TestUnsupported(t *testing.T) {
	t.Parallel()

	for goos, want := range map[string]struct {
		err  error
		text string
	}{
		"windows": {errNotAMD64, "64-bit x86 build"},
		"linux":   {errNotWindows, "-demo"},
	} {
		got := unsupported(goos)
		if !errors.Is(got, want.err) || !strings.Contains(got.Error(), want.text) {
			t.Errorf("%s: %v", goos, got)
		}
	}
}
