//go:build windows

package win

import (
	"os"
	"os/exec"
	"testing"
)

// helperEnv makes the test binary, started by TestRestrictDLLSearch, run
// its child's part.
const helperEnv = "SKYDEMON_WIN_HELPER"

// A process runs, from when it started, until it ended; then it, or one
// that reuses its PID, doesn't count.
func TestProcessStarted(t *testing.T) {
	t.Parallel()

	self, err := SelfStarted()
	if err != nil || self == 0 {
		t.Fatalf("self: %d %v", self, err)
	}

	again, err := ProcessStarted(os.Getpid())
	if err != nil || again != self {
		t.Errorf("self by its PID: %d %v, want %d", again, err, self)
	}

	cmd := exec.CommandContext(t.Context(), "ping", "-n", "60", "127.0.0.1")

	err = cmd.Start()
	if err != nil {
		t.Fatal(err)
	}

	child, err := ProcessStarted(cmd.Process.Pid)
	if err != nil || child < self {
		t.Errorf("child: %d %v", child, err)
	}

	_ = cmd.Process.Kill()
	_ = cmd.Wait()

	// A process that reuses the PID meanwhile started later.
	again, err = ProcessStarted(cmd.Process.Pid)
	if err == nil && again == child {
		t.Error("ended, but runs")
	}
}

// MSFS doesn't run on the test's machine, e.g. GitHub's runner, which
// the process list tells in full.
func TestMSFSRunningNot(t *testing.T) {
	t.Parallel()

	if MSFSRunning() {
		t.Error("MSFS runs, or the process list can't be read")
	}
}

// RestrictDLLSearch works, in a child process, as it changes where the
// whole process loads DLLs from.
func TestRestrictDLLSearch(t *testing.T) {
	if os.Getenv(helperEnv) == "1" {
		err := RestrictDLLSearch()
		if err != nil {
			t.Fatal(err)
		}

		return
	}

	t.Parallel()

	cmd := exec.CommandContext(t.Context(), os.Args[0], //nolint:gosec // the test binary
		"-test.run=^TestRestrictDLLSearch$")

	cmd.Env = append(os.Environ(), helperEnv+"=1")

	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Errorf("%v\n%s", err, out)
	}
}
