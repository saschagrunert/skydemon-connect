//go:build windows

package win

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

func TestWatchProcess(t *testing.T) {
	t.Parallel()

	// A child that waits until it is killed.
	cmd := exec.CommandContext(t.Context(), "ping", "-n", "60", "127.0.0.1")

	err := cmd.Start()
	if err != nil {
		t.Fatal(err)
	}

	isPing := func(_ syscall.Handle, path string) bool {
		return strings.EqualFold(filepath.Base(path), "PING.EXE")
	}

	p := openProcess(cmd.Process.Pid, func(syscall.Handle, string) bool { return false })
	if !errors.Is(p.err, errNotWatched) {
		t.Errorf("a process not accepted: %v", p.err)
	}

	p = openProcess(cmd.Process.Pid, isPing)
	if p.err != nil {
		t.Fatal(p.err)
	}

	ctx, watched := p.UntilExits(t.Context(), testutil.Log(t))
	if !watched {
		t.Fatal("not watched")
	}

	// The child started after us, so it isn't taken for our parent.
	h, err := syscall.OpenProcess(queryLimited, false, uint32(cmd.Process.Pid))
	if err != nil {
		t.Fatal(err)
	}

	if startedBeforeUs(h) {
		t.Error("a child counts as started before us")
	}

	_ = syscall.CloseHandle(h)

	select {
	case <-ctx.Done():
		t.Fatal("done before the process exited")
	case <-time.After(100 * time.Millisecond):
	}

	_ = cmd.Process.Kill()
	_ = cmd.Wait()

	select {
	case <-ctx.Done():
	case <-time.After(10 * time.Second):
		t.Error("not done after the process exited")
	}
}

// A watch whose context is done ends then, and doesn't tell of the
// process's exit after.
func TestWatchEndsWithContext(t *testing.T) {
	t.Parallel()

	cmd := exec.CommandContext(t.Context(), "ping", "-n", "60", "127.0.0.1")

	err := cmd.Start()
	if err != nil {
		t.Fatal(err)
	}

	p := openProcess(cmd.Process.Pid, func(syscall.Handle, string) bool { return true })
	if p.err != nil {
		t.Fatal(p.err)
	}

	parent, cancel := context.WithCancel(t.Context())
	l, out := testutil.Logger()

	ctx, watched := p.UntilExits(parent, l)
	if !watched {
		t.Fatal("not watched")
	}

	cancel()
	<-ctx.Done()

	// The watch ends with the context; give it a moment, then end the
	// process.
	time.Sleep(100 * time.Millisecond)

	_ = cmd.Process.Kill()
	_ = cmd.Wait()

	time.Sleep(100 * time.Millisecond)

	if strings.Contains(out.String(), "exited") {
		t.Errorf("told of the exit after the end:\n%s", out)
	}
}

// A process opened before it exits, as MSFS is before a start waits for
// another copy, ends the watch once watched, though it exited before.
func TestOpenProcessExitedBeforeWatch(t *testing.T) {
	t.Parallel()

	cmd := exec.CommandContext(t.Context(), "ping", "-n", "60", "127.0.0.1")

	err := cmd.Start()
	if err != nil {
		t.Fatal(err)
	}

	p := openProcess(cmd.Process.Pid, func(syscall.Handle, string) bool { return true })
	if p.err != nil {
		t.Fatal(p.err)
	}

	if p.Exited() {
		t.Error("exited while running")
	}

	_ = cmd.Process.Kill()
	_ = cmd.Wait()

	if !p.Exited() {
		t.Error("exit not seen")
	}

	ctx, watched := p.UntilExits(t.Context(), testutil.Log(t))
	if !watched {
		t.Fatal("not watched")
	}

	// The handle went to the watch: not asked again, nor watched twice.
	again, watchedAgain := p.UntilExits(t.Context(), testutil.Log(t))
	if p.Exited() || watchedAgain || again != t.Context() {
		t.Errorf("after the watch: exited %v, watched again %v", p.Exited(), watchedAgain)
	}

	select {
	case <-ctx.Done():
	case <-time.After(10 * time.Second):
		t.Error("not done for a process that exited before it was watched")
	}

	// One not accepted isn't watched, and the context is the one given.
	p = openProcess(os.Getpid(), func(syscall.Handle, string) bool { return false })

	ctx, watched = p.UntilExits(t.Context(), testutil.Log(t))
	if watched || ctx != t.Context() || !errors.Is(p.err, errNotWatched) || p.Exited() {
		t.Errorf("not accepted: watched %v, %v", watched, p.err)
	}
}

// pollExit, the fallback when waiting fails, reports a process that
// exited, and gives up once ctx is done for one that still runs.
func TestPollExit(t *testing.T) {
	t.Parallel()

	cmd := exec.CommandContext(t.Context(), "cmd", "/c", "exit 3")

	err := cmd.Start()
	if err != nil {
		t.Fatal(err)
	}

	const access = synchronize | queryLimited

	h, err := syscall.OpenProcess(access, false, uint32(cmd.Process.Pid))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = syscall.CloseHandle(h) }()

	_ = cmd.Wait()

	if !pollExit(t.Context(), h) {
		t.Error("an exited process: not reported")
	}

	self, err := syscall.GetCurrentProcess()
	if err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(t.Context())
	cancel()

	if pollExit(ctx, self) {
		t.Error("this process: reported as exited")
	}
}

// A watch that can check its process neither by waiting for it nor by its
// exit code gives up, which GaveUp tells, and its context isn't done: the
// app then ends with the SimConnect session.
func TestWatchGivesUp(t *testing.T) {
	t.Parallel()

	const vmRead = 0x0010 // PROCESS_VM_READ: neither SYNCHRONIZE nor a query

	h, err := syscall.OpenProcess(vmRead, false, uint32(os.Getpid()))
	if err != nil {
		t.Fatal(err)
	}

	p := &Process{h: h, name: `C:\MSFS\FlightSimulator2024.exe`}
	if p.GaveUp() {
		t.Error("gave up before watching")
	}

	ctx, watched := p.UntilExits(t.Context(), testutil.Log(t))
	if !watched {
		t.Fatal("not watched")
	}

	if !testutil.WaitFor(10*time.Second, p.GaveUp) {
		t.Fatal("still watching a process it can't check")
	}

	if ctx.Err() != nil {
		t.Error("done, though the process runs")
	}
}
