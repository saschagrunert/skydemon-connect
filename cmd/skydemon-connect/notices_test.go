package main

import (
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/tray"
)

// A balloonQueue hands out its balloons in the order given, once, the
// latest of each title: one producer's never takes the place of
// another's, e.g. a SimBrief plan imported that of openAIP refusing the
// key.
func TestBalloonQueue(t *testing.T) {
	t.Parallel()

	var none *balloonQueue

	none.add(warningBalloon("x"))

	if none.take() != nil {
		t.Error("nil queue took a balloon")
	}

	queue := new(balloonQueue)
	queue.add(nil)
	queue.add(warningBalloon("1"))
	queue.add(&tray.Balloon{Title: autoTitle, Text: "plan 1", Warning: false, Show: nil})
	queue.add(warningBalloon("2"))
	queue.add(&tray.Balloon{Title: autoTitle, Text: "plan 2", Warning: false, Show: nil})

	for _, want := range []string{"2", "plan 2"} {
		if b := queue.take(); b == nil || b.Text != want {
			t.Errorf("took %+v, want %q", b, want)
		}
	}

	if b := queue.take(); b != nil {
		t.Errorf("took %+v once all were", b)
	}
}
