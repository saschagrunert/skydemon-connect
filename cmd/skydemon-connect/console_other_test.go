//go:build !windows

package main

import (
	"bufio"
	"context"
	"errors"
	"log"
	"os"
	"os/exec"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/simconnect"
)

// interruptChild is the environment variable that makes the test binary
// run as TestSecondInterrupt's child.
const interruptChild = "SKYDEMONCONNECT_TEST_INTERRUPT_CHILD"

// The first Ctrl+C stops the console, and says that a second quits at
// once; the second does, also while the routes are stuck, which the end
// would wait for routesWait. Run in a child process, which the second
// Ctrl+C ends; Windows has no SIGINT to send it.
func TestSecondInterrupt(t *testing.T) {
	if os.Getenv(interruptChild) == "1" {
		interruptedChild()

		return
	}

	t.Parallel()

	cmd := exec.CommandContext(t.Context(), os.Args[0], //nolint:gosec // the test binary
		"-test.run=^TestSecondInterrupt$")

	cmd.Env = append(os.Environ(), interruptChild+"=1")

	out, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}

	err = cmd.Start()
	if err != nil {
		t.Fatal(err)
	}

	lines := make(chan string)

	go func() {
		defer close(lines)

		for s := bufio.NewScanner(out); s.Scan(); {
			lines <- s.Text()
		}
	}()

	waitFor := func(want string) {
		t.Helper()

		for {
			select {
			case line, ok := <-lines:
				if !ok {
					t.Fatalf("no %q", want)
				}

				if strings.Contains(line, want) {
					return
				}
			case <-time.After(10 * time.Second):
				t.Fatalf("no %q in time", want)
			}
		}
	}

	waitFor("routes stuck")

	err = cmd.Process.Signal(os.Interrupt)
	if err != nil {
		t.Fatal(err)
	}

	waitFor("console: stopping; press Ctrl+C again to quit at once")

	start := time.Now()

	err = cmd.Process.Signal(os.Interrupt)
	if err != nil {
		t.Fatal(err)
	}

	// The rest of the output, until the child ends.
	go func() {
		for line := range lines {
			_ = line
		}
	}()

	err = cmd.Wait()

	var (
		exit   *exec.ExitError
		status syscall.WaitStatus
	)

	if errors.As(err, &exit) {
		status, _ = exit.Sys().(syscall.WaitStatus)
	}

	if status.Signal() != syscall.SIGINT || time.Since(start) >= routesWait {
		t.Errorf("after the second Ctrl+C: %v, after %v", err, time.Since(start))
	}
}

// interruptedChild runs the console with routes that never end, until
// interrupted.
func interruptedChild() {
	c, usage, err := parseFlags([]string{"-demo", "-quiet", "-udp=127.0.0.1:9"})
	if err != nil {
		log.Fatal(usage)
	}

	stuck := func(ctx context.Context, _ *config, _ routeLinks, l *log.Logger) {
		l.Printf("routes stuck")
		<-ctx.Done()

		select {} // stuck past the end
	}

	status := &statusLine{out: os.Stdout}

	_ = untilInterrupt(status, onSessionEnd, func(ctx context.Context) error {
		return runConsole(ctx, &c, status, simconnect.Run, stuck, statusEvery)
	})
}
