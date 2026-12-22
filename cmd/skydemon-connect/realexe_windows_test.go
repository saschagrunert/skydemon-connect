//go:build windows

package main

import (
	"context"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/logfile"
)

const (
	// realExeWait bounds how long TestRealExe waits for the first XGPS.
	realExeWait = 30 * time.Second
	// maxDatagram is more than any message the app sends.
	maxDatagram = 2048
)

// The exe CI ships, which it extracts from the zip to a folder that isn't
// a temporary one and names in SKYDEMONCONNECT_EXE: started with the demo,
// in a console of its own and then as pilots run it, in the tray, it
// sends XGPS to the UDP port it is given. An exe that doesn't start, e.g.
// as its manifest or resources are broken, fails, and so does one that
// shows a box instead, which waits until it is ended, and one in the tray
// that crashes or logs a panic. One after the other, as only one copy
// runs. Skipped without the variable.
func TestRealExe(t *testing.T) {
	t.Parallel()

	exe := os.Getenv("SKYDEMONCONNECT_EXE")
	if exe == "" {
		t.Skip("SKYDEMONCONNECT_EXE not set")
	}

	runRealExe(t, exe, "-console", "-demo", "-quiet")

	// The logs of a run before in the exe's folder, which CI made, go,
	// so that the test runs again there; elsewhere, e.g. in
	// %LOCALAPPDATA%, only those this run writes count.
	dir := filepath.Dir(exe)
	for _, name := range []string{
		logfile.Name, logfile.Previous, logfile.Older, logfile.Crash, logfile.Other,
	} {
		_ = os.Remove(filepath.Join(dir, name))
	}

	started := time.Now().Add(-time.Second)

	runRealExe(t, exe, "-demo")

	// The tray's log is in the first folder logDirs takes, e.g. not next
	// to the exe where others may change it, as on CI's runners, which
	// run elevated: without a panic, and no crash of it kept.
	logged := ""

	for _, d := range logDirs(exe) {
		path := filepath.Join(d, logfile.Name)

		st, err := os.Stat(path)
		if err == nil && st.ModTime().After(started) {
			logged = path

			break
		}
	}

	if logged == "" {
		t.Fatalf("no log written in %q", logDirs(exe))
	}

	t.Logf("tray log: %s", logged)

	b, err := os.ReadFile(logged)
	if err != nil || strings.Contains(string(b), "panic:") {
		t.Errorf("log: %v\n%s", err, b)
	}

	st, err := os.Stat(filepath.Join(filepath.Dir(logged), logfile.Crash))
	if err == nil && st.ModTime().After(started) {
		t.Errorf("%s kept", logfile.Crash)
	}
}

// runRealExe starts exe with args, sending to a UDP port of its own, and
// waits for its first XGPS, within realExeWait; then it ends it.
func runRealExe(t *testing.T, exe string, args ...string) {
	t.Helper()

	addr, xgps := listenXGPS(t)

	ctx, cancel := context.WithTimeout(t.Context(), realExeWait)
	defer cancel()

	cmd := exec.CommandContext(ctx, exe, //nolint:gosec // the exe under test
		append(args, "-udp", addr)...)

	err := cmd.Start()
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

	select {
	case s := <-xgps:
		t.Logf("%s %v sent %q", exe, args, s)
	case <-exited:
		// The context kills the exe as it ends, which may be seen first.
		if ctx.Err() != nil {
			t.Fatalf("%s %v sent no XGPS within %v", exe, args, realExeWait)
		}

		t.Fatalf("%s %v ended before it sent XGPS: %v", exe, args, waitErr)
	case <-ctx.Done():
		t.Fatalf("%s %v sent no XGPS within %v", exe, args, realExeWait)
	}
}

// listenXGPS listens on a UDP port of its own until the test ends, and
// returns its address and the first XGPS sent there.
func listenXGPS(t *testing.T) (string, <-chan string) {
	t.Helper()

	conn, err := (&net.ListenConfig{}).ListenPacket(t.Context(), "udp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = conn.Close() })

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

	return conn.LocalAddr().String(), xgps
}
