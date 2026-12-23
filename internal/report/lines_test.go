package report_test

import (
	"log"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/report"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// Lines said while the log is stalled hold up no one who says them, and
// are written in the order said once it goes on, by whoever writes.
func TestLinesWhileLogStalls(t *testing.T) {
	t.Parallel()

	w := &stallingWriter{
		stalled: make(chan struct{}), resume: make(chan struct{}), stalling: true,
	}
	lines := report.NewLines(log.New(w, "", 0))
	written, said := make(chan struct{}), make(chan struct{})

	lines.Say("1")

	go func() {
		lines.Write()
		close(written)
	}()

	<-w.stalled

	go func() {
		for _, line := range []string{"2", "", "3"} {
			lines.Say(line)
			lines.Write()
		}

		close(said)
	}()

	select {
	case <-said:
	case <-time.After(5 * time.Second):
		t.Error("held up by the log")
	}

	close(w.resume)
	<-written
	<-said

	if got := w.out.String(); got != "1\n2\n3\n" {
		t.Errorf("log %q", got)
	}
}

// Once every Write returned, e.g. as the app ends, no line said is
// missing, and they are in the order said, however many said and wrote
// them at once.
func TestLinesAllWritten(t *testing.T) {
	t.Parallel()

	var (
		out    testutil.Buffer
		saying sync.Mutex
		want   []string
		wg     sync.WaitGroup
	)

	lines := report.NewLines(log.New(&out, "", 0))

	for range 8 {
		wg.Go(func() {
			for range 200 {
				saying.Lock()

				line := strconv.Itoa(len(want))
				want = append(want, line)
				lines.Say(line)
				saying.Unlock()

				lines.Write()
			}
		})
	}

	wg.Wait()

	if got := strings.Fields(out.String()); !slices.Equal(got, want) {
		t.Errorf("%d lines of %d, or not in order", len(got), len(want))
	}
}
