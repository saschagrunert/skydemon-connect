package background

import "testing"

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
