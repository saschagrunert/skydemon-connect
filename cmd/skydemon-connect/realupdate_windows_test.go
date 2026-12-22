//go:build windows

package main

import (
	"bytes"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
	"unsafe"

	"github.com/saschagrunert/skydemon-connect/internal/logfile"
	"github.com/saschagrunert/skydemon-connect/internal/update"
)

const (
	// updateFrom and updateTo are the versions of the exes of
	// TestRealUpdate, older than any published.
	updateFrom = "v0.0.1"
	updateTo   = "v0.0.2"
	// crashedStarts is more starts that didn't get as far as the tray
	// than an update is given.
	crashedStarts = 100
	// updatePoll is how often the test looks at the journal.
	updatePoll = 100 * time.Millisecond
)

// Two exes as they ship, of updateFrom and updateTo, which CI builds, each
// in the folder of its version in the one SKYDEMONCONNECT_UPDATE names:
// the update between them, from where the old one swapped the files on,
// which this test does in its place, with the journal it writes then. The
// new exe, started, confirms the update and deletes the old one. After
// starts that didn't get that far, it puts the old exe back, in place of
// itself, running, and starts that. The download, and the old exe's own
// swap and start of the new one, are left to internal/update's tests. One
// after the other, as only one copy runs. Skipped without the variable.
func TestRealUpdate(t *testing.T) {
	t.Parallel()

	built := os.Getenv("SKYDEMONCONNECT_UPDATE")
	if built == "" {
		t.Skip("SKYDEMONCONNECT_UPDATE not set")
	}

	oldExe := readExe(t, built, updateFrom)
	newExe := readExe(t, built, updateTo)

	realUpdateConfirms(t, swappedUpdate(t, oldExe, newExe, 0), newExe)
	realUpdateHandsBack(t, swappedUpdate(t, oldExe, newExe, crashedStarts), oldExe)
}

// readExe reads the exe of version v below dir.
func readExe(t *testing.T, dir, v string) []byte {
	t.Helper()

	b, err := os.ReadFile(filepath.Join(dir, v, update.ExeName))
	if err != nil {
		t.Fatal(err)
	}

	return b
}

// swappedUpdate is the path of the exe newExe in a folder of its own, as
// the swap of an update leaves it: with oldExe next to it, and the
// journal, pending, after starts that didn't confirm it. The folder is in
// %LOCALAPPDATA%, which only the user, administrators and SYSTEM may
// change: a copy run as administrator, as on CI's runners, leaves an
// update alone where others may change its folder, or one above, e.g. on
// their D:.
func swappedUpdate(t *testing.T, oldExe, newExe []byte, starts int) string {
	t.Helper()

	local, err := os.UserCacheDir()
	if err != nil {
		t.Fatal(err)
	}

	dir, err := os.MkdirTemp(local, "SkyDemonConnect-test-") //nolint:usetesting // see above
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.RemoveAll(dir) })

	exe := filepath.Join(dir, update.ExeName)

	for path, b := range map[string][]byte{exe: newExe, exe + update.OldExt: oldExe} {
		err = os.WriteFile(path, b, 0o700)
		if err != nil {
			t.Fatal(err)
		}
	}

	files := []string{update.ExeName}

	err = update.WriteJournal(dir, &update.Journal{
		From: updateFrom, To: updateTo, Channel: update.Releases.String(),
		State: update.Pending, Replaced: files, Files: files, Was: files, Starts: starts,
	})
	if err != nil {
		t.Fatal(err)
	}

	// The exe would start all the same, and the test see no update.
	if who := exeExposure(exe); who != "" {
		t.Fatalf("the updates would be off, as others may change %s", who)
	}

	return exe
}

// realUpdateConfirms starts exe, the new version, whose bytes are newExe:
// it flies the demo, confirms the update, and deletes the old exe.
func realUpdateConfirms(t *testing.T, exe string, newExe []byte) {
	t.Helper()

	_, stop := startUpdated(t, exe)
	defer stop()

	dir := filepath.Dir(exe)
	deadline := time.Now().Add(realExeWait)

	j, err := update.ReadJournal(dir)
	for (err != nil || j.State != update.Done) && time.Now().Before(deadline) {
		time.Sleep(updatePoll)

		j, err = update.ReadJournal(dir)
	}

	if err != nil || j.State != update.Done {
		t.Fatalf("the update isn't done within %v: %+v, %v\n%s", realExeWait, j, err,
			updateLogs(exe))
	}

	_, err = os.Stat(exe + update.OldExt)
	if !os.IsNotExist(err) {
		t.Errorf("the old exe is left: %v", err)
	}

	checkUpdated(t, exe, newExe, "update: "+updateTo+" runs, updated from "+updateFrom)
}

// realUpdateHandsBack starts exe, the new version, after too many starts
// that didn't confirm the update: it puts back the old exe, whose bytes
// are oldExe, starts that, which flies the demo, and ends.
func realUpdateHandsBack(t *testing.T, exe string, oldExe []byte) {
	t.Helper()

	exited, stop := startUpdated(t, exe)
	defer stop()

	select {
	case <-exited:
	case <-time.After(realExeWait):
		t.Errorf("the new version didn't end within %v\n%s", realExeWait, updateLogs(exe))
	}

	j, err := update.ReadJournal(filepath.Dir(exe))
	if err != nil || j.State != update.Failed {
		t.Errorf("the update hasn't failed: %+v, %v\n%s", j, err, updateLogs(exe))
	}

	checkUpdated(t, exe, oldExe, "SkyDemonConnect "+updateFrom+" starting")
}

// checkUpdated fails unless the file at exe is want, and the log of the
// copy that runs tells line, and no panic.
func checkUpdated(t *testing.T, exe string, want []byte, line string) {
	t.Helper()

	got, err := os.ReadFile(exe)
	if err != nil || !bytes.Equal(got, want) {
		t.Errorf("%s isn't the version it should be: %d bytes, want %d, %v", exe, len(got),
			len(want), err)
	}

	logs := updateLogs(exe)
	log, _, _ := strings.Cut(logs, previousLog)

	if !strings.Contains(log, line) || strings.Contains(logs, "panic:") {
		t.Errorf("no %q in the log, or a panic:\n%s", line, logs)
	}
}

// previousLog is the line above the log before in updateLogs.
const previousLog = "\n--- the log before ---\n"

// updateLogs are the log of exe and the one before, as far as they can be
// read.
func updateLogs(exe string) string {
	dir := logDirs(exe)[0]
	now, _ := os.ReadFile(filepath.Join(dir, logfile.Name))
	before, _ := os.ReadFile(filepath.Join(dir, logfile.Previous))

	return string(now) + previousLog + string(before)
}

// startUpdated starts exe in the tray with the demo, asking for no
// updates, and waits until it, or a copy it started, sends XGPS, within
// realExeWait. It returns what is closed once exe ended, and how to end
// both.
func startUpdated(t *testing.T, exe string) (<-chan struct{}, func()) {
	t.Helper()

	addr, xgps := listenXGPS(t)
	//nolint:gosec // the exe under test
	cmd := exec.CommandContext(t.Context(), exe, "-demo", "-updates", "off", "-udp", addr)

	err := cmd.Start()
	if err != nil {
		t.Fatal(err)
	}

	exited := make(chan struct{})

	go func() {
		_ = cmd.Wait()

		close(exited)
	}()

	stop := func() {
		_ = cmd.Process.Kill()

		<-exited
		endCopies(t, cmd.Process.Pid)
	}

	select {
	case s := <-xgps:
		t.Logf("%s sent %q", exe, s)
	case <-time.After(realExeWait):
		stop()
		t.Fatalf("%s sent no XGPS within %v\n%s", exe, realExeWait, updateLogs(exe))
	}

	return exited, stop
}

// endCopies ends the copies of the app that the process parent started,
// which has ended.
func endCopies(t *testing.T, parent int) {
	t.Helper()

	snapshot, err := syscall.CreateToolhelp32Snapshot(syscall.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		t.Errorf("list the processes: %v", err)

		return
	}

	defer func() { _ = syscall.CloseHandle(snapshot) }()

	var entry syscall.ProcessEntry32

	entry.Size = uint32(unsafe.Sizeof(entry))

	for err = syscall.Process32First(snapshot, &entry); err == nil; {
		if int(entry.ParentProcessID) == parent &&
			strings.EqualFold(syscall.UTF16ToString(entry.ExeFile[:]), update.ExeName) {
			endProcess(t, int(entry.ProcessID))
		}

		err = syscall.Process32Next(snapshot, &entry)
	}
}

// endProcess ends the process pid, and waits for it to be gone.
func endProcess(t *testing.T, pid int) {
	t.Helper()

	p, err := os.FindProcess(pid)
	if err != nil {
		return
	}

	err = p.Kill()
	if err != nil {
		t.Errorf("end process %d: %v", pid, err)

		return
	}

	_, _ = p.Wait()
}
