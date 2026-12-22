//go:build windows

package win

import (
	"os"
	"os/exec"
	"testing"
	"time"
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

// The process list is read in full, and has this process in it; MSFS
// runs as it tells, e.g. not on GitHub's runner, also on a PC that runs
// it.
func TestAnyProcess(t *testing.T) {
	t.Parallel()

	self := uint32(os.Getpid())

	found, err := anyProcess(func(pid uint32, _ string) bool { return pid == self })
	if !found || err != nil {
		t.Errorf("this process: %v, %v", found, err)
	}

	found, err = anyProcess(func(uint32, string) bool { return false })
	if found || err != nil {
		t.Errorf("none: %v, %v", found, err)
	}

	runs, err := anyProcess(func(_ uint32, name string) bool { return isMSFS(name) })
	if err != nil || MSFSRunning() != runs {
		t.Errorf("MSFS runs %v, MSFSRunning %v: %v", runs, MSFSRunning(), err)
	}
}

// MSFS 2024's start is its process's, a moment of today for this one, 0
// where another has the name, by its path, and where none runs, e.g. on
// GitHub's runner.
func TestMSFSStarted(t *testing.T) {
	t.Parallel()

	self, err := SelfStarted()
	if err != nil {
		t.Fatal(err)
	}

	if ago := time.Since(time.Unix(0, self)); ago < 0 || ago > time.Hour {
		t.Errorf("this process started %v ago", ago)
	}

	pid := uint32(os.Getpid())

	got, err := msfs2024Started(pid, "FlightSimulator2024.exe")
	if err != nil || got != self {
		t.Errorf("as MSFS 2024: %d, %v, want %d", got, err, self)
	}

	got, err = msfs2024Started(pid, "FlightSimulator.exe")
	if err != nil || got != 0 {
		t.Errorf("as MSFS 2020: %d, %v", got, err)
	}

	got, err = MSFSStarted()
	if err != nil || got != 0 && !MSFSRunning() {
		t.Errorf("MSFS started at %d, runs %v: %v", got, MSFSRunning(), err)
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
