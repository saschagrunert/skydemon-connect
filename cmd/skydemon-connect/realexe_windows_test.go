//go:build windows

package main

import (
	"context"
	"net"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"
)

const (
	// realExeWait bounds how long TestRealExe waits for the first XGPS.
	realExeWait = 30 * time.Second
	// maxDatagram is more than any message the app sends.
	maxDatagram = 2048
)

// The exe CI ships, which it extracts from the zip to a folder that isn't
// a temporary one and names in SKYDEMONCONNECT_EXE: started with the demo
// in a console of its own, it sends XGPS to the UDP port it is given. An
// exe that doesn't start, e.g. as its manifest or resources are broken,
// fails, and so does one that shows a box instead, which waits until it
// is ended. Skipped without the variable.
func TestRealExe(t *testing.T) {
	t.Parallel()

	exe := os.Getenv("SKYDEMONCONNECT_EXE")
	if exe == "" {
		t.Skip("SKYDEMONCONNECT_EXE not set")
	}

	conn, err := (&net.ListenConfig{}).ListenPacket(t.Context(), "udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithTimeout(t.Context(), realExeWait)
	defer cancel()

	cmd := exec.CommandContext(ctx, exe, //nolint:gosec // the exe under test
		"-console", "-demo", "-quiet", "-udp", conn.LocalAddr().String())

	err = cmd.Start()
	if err != nil {
		t.Fatal(err)
	}

	var waitErr error

	exited := make(chan struct{})

	go func() {
		waitErr = cmd.Wait()

		close(exited)
	}()

	defer func() {
		_ = cmd.Process.Kill()

		<-exited
	}()

	xgps := make(chan string, 1)

	go func() {
		buf := make([]byte, maxDatagram)

		for {
			n, _, err := conn.ReadFrom(buf)
			if err != nil {
				return
			}

			if s := string(buf[:n]); strings.HasPrefix(s, "XGPS") {
				xgps <- s

				return
			}
		}
	}()

	select {
	case s := <-xgps:
		t.Logf("%s sent %q", exe, s)
	case <-exited:
		// The context kills the exe as it ends, which may be seen first.
		if ctx.Err() != nil {
			t.Fatalf("%s sent no XGPS within %v", exe, realExeWait)
		}

		t.Fatalf("%s ended before it sent XGPS: %v", exe, waitErr)
	case <-ctx.Done():
		t.Fatalf("%s sent no XGPS within %v", exe, realExeWait)
	}
}
