package main

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// writeLog writes text to the log openLog opens in dir and returns its
// path.
func writeLog(t *testing.T, dir, text string) string {
	t.Helper()

	f := openLog(dir).file
	if f == nil {
		t.Fatal("no log")
	}

	newLogger(f).Print(text)

	_ = f.Close()

	return f.Name()
}

func TestOpenLog(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	if path := writeLog(t, dir, "first run"); path != filepath.Join(dir, logName) {
		t.Fatalf("log %q", path)
	}

	// The second start keeps the first one's log.
	path := writeLog(t, dir, "second run")

	prev, err := os.ReadFile(filepath.Join(dir, previousLog))
	if err != nil || !strings.HasSuffix(string(prev), " first run\n") {
		t.Errorf("previous log %q, %v", prev, err)
	}

	cur, err := os.ReadFile(path)
	if err != nil || !strings.HasSuffix(string(cur), " second run\n") {
		t.Errorf("log %q, %v", cur, err)
	}
}

func TestOpenLogFallback(t *testing.T) {
	t.Parallel()

	// A file where the folder should be: no log can go there, on any OS
	// and as any user, which a read-only folder doesn't give.
	readOnly := filepath.Join(t.TempDir(), "not-a-folder")

	err := os.WriteFile(readOnly, nil, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	fallback := t.TempDir()

	opened := openLog(readOnly, fallback)
	f := opened.file

	if f == nil || f.Name() != filepath.Join(fallback, logName) || opened.busy != nil {
		t.Errorf("log %+v, want it in the fallback", opened)
	}

	if f != nil {
		_ = f.Close()
	}

	f = openLog(readOnly).file
	if f != nil {
		t.Errorf("log %q without a writable folder", f.Name())
	}

	newLogger(f).Print("discarded")
}

// When the previous log can't be moved aside, as when another copy in
// another Windows session has it open, it is left alone: this start logs
// to a file of its own.
func TestOpenLogKeepsBusyLog(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	busy := filepath.Join(dir, logName)

	err := os.WriteFile(busy, []byte("another session\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	// A non-empty directory where the previous log would go makes the
	// move fail, as an open file does on Windows.
	err = os.MkdirAll(filepath.Join(dir, previousLog, "x"), 0o750)
	if err != nil {
		t.Fatal(err)
	}

	opened := openLog(dir)
	if f := opened.file; f == nil || f.Name() == busy || !isPerProcessLog(f.Name()) ||
		opened.busy == nil {
		t.Fatalf("log %+v", opened)
	}

	_ = opened.file.Close()

	if text := busyText(opened.busy); !strings.Contains(text, "log: "+logName+" is in use") ||
		!strings.Contains(text, opened.busy.Error()) {
		t.Errorf("busy %q", text)
	}

	got, err := os.ReadFile(busy)
	if err != nil || string(got) != "another session\n" {
		t.Errorf("the other log: %q, %v", got, err)
	}
}

// A log another copy created between our move and our create is not
// truncated: the exclusive create fails, and this start gets its own.
func TestCreateLogExclusive(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	theirs := filepath.Join(dir, logName)

	// The move finds nothing, and the other copy creates its log right
	// after: it is there when this one creates its own.
	rename := func(string, string) error {
		err := os.WriteFile(theirs, []byte("other copy\n"), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		return os.ErrNotExist
	}

	opened, err := createLogWith(dir, rename)
	if err != nil {
		t.Fatal(err)
	}

	_ = opened.file.Close()

	if !isPerProcessLog(opened.file.Name()) || !errors.Is(opened.busy, fs.ErrExist) {
		t.Errorf("log %+v, want a per-process one", opened)
	}

	got, err := os.ReadFile(theirs)
	if err != nil || string(got) != "other copy\n" {
		t.Errorf("the other copy's log: %q, %v", got, err)
	}
}

// A per-process log left by an exited process whose PID we now have is
// overwritten, not a reason to log elsewhere.
func TestCreateLogReusedPID(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	stale := filepath.Join(dir, fmt.Sprintf("%s.%d.log", logStem, os.Getpid()))

	err := os.WriteFile(stale, []byte("a process long gone\n"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	// The main log is busy, so this start needs its own.
	busy := func(string, string) error { return os.ErrPermission }

	opened, err := createLogWith(dir, busy)
	if err != nil || !errors.Is(opened.busy, os.ErrPermission) {
		t.Fatal(err, opened.busy)
	}

	f := opened.file
	_ = f.Close()

	got, err := os.ReadFile(stale)
	if f.Name() != stale || err != nil || len(got) != 0 {
		t.Errorf("log %q, old content %q, %v", f.Name(), got, err)
	}
}

// A start that mustn't touch the main log, e.g. an -auto copy while another
// copy runs, gets one of its own, in the first folder it can write to.
func TestOpenOwnLog(t *testing.T) {
	t.Parallel()

	notADir := filepath.Join(t.TempDir(), "file")

	err := os.WriteFile(notADir, nil, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	dir := t.TempDir()

	f := openOwnLog(notADir, dir)
	if f == nil {
		t.Fatal("no log")
	}

	_ = f.Close()

	if f.Name() != ownLog(dir) || !isPerProcessLog(f.Name()) {
		t.Errorf("log %q, want %q", f.Name(), ownLog(dir))
	}

	if f := openOwnLog(notADir); f != nil {
		t.Errorf("log %q without a writable folder", f.Name())
	}
}

// A start by MSFS with a wrong option logs it, its first line, to a log of
// its own, and says when it can't.
func TestLogUsage(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	if !logUsage("-baud needs a whole number\n\nRun with -help to see the options.", dir) {
		t.Fatal("not logged")
	}

	got, err := os.ReadFile(ownLog(dir))
	if err != nil || !strings.HasSuffix(string(got),
		"not started, an option in exe.xml is wrong: -baud needs a whole number\n") {
		t.Errorf("log %q, %v", got, err)
	}

	notADir := filepath.Join(dir, "file")

	err = os.WriteFile(notADir, nil, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	if logUsage("x", notADir) {
		t.Error("logged without a folder")
	}
}

// Why a start by MSFS didn't start goes to its own log, where it can.
func TestLogNotStarted(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	if !logNotStarted(tempDirTestText, dir) {
		t.Fatal("not logged")
	}

	got, err := os.ReadFile(ownLog(dir))
	if err != nil || !strings.HasSuffix(string(got), "not started: "+tempDirTestText+"\n") {
		t.Errorf("log %q, %v", got, err)
	}

	notADir := filepath.Join(dir, "file")

	err = os.WriteFile(notADir, nil, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	if logNotStarted("x", notADir) {
		t.Error("logged without a folder")
	}
}

// tempDirTestText is a reason not to start.
const tempDirTestText = "SkyDemonConnect is running from inside the zip"

func isPerProcessLog(path string) bool {
	return strings.HasPrefix(filepath.Base(path), logStem+".") &&
		filepath.Base(path) != logName && filepath.Base(path) != previousLog
}

// Per-process logs are cleaned up after a week; the current and previous
// log are not, nor a log kept under another name; also in a folder whose
// name holds pattern characters.
func TestRemoveOldLogs(t *testing.T) {
	t.Parallel()

	for _, folder := range []string{"logs", "MSFS [2024]"} {
		dir := filepath.Join(t.TempDir(), folder)

		err := os.Mkdir(dir, 0o700)
		if err != nil {
			t.Fatal(err)
		}

		week := time.Now().Add(-oldLogAge - time.Hour)
		kept := "SkyDemonConnect.crash-2026-05.log"

		for _, name := range []string{
			"SkyDemonConnect.123.log", "SkyDemonConnect.456.log", previousLog, logName, kept,
		} {
			p := filepath.Join(dir, name)

			err := os.WriteFile(p, nil, 0o600)
			if err != nil {
				t.Fatal(err)
			}

			if name != "SkyDemonConnect.456.log" {
				err = os.Chtimes(p, week, week)
				if err != nil {
					t.Fatal(err)
				}
			}
		}

		removeOldLogs(dir, time.Now().Add(-oldLogAge))

		entries, err := os.ReadDir(dir)
		if err != nil {
			t.Fatal(err)
		}

		left := make([]string, 0, len(entries))
		for _, entry := range entries {
			left = append(left, entry.Name())
		}

		want := []string{"SkyDemonConnect.456.log", kept, logName, previousLog} // sorted
		if !slices.Equal(left, want) {
			t.Errorf("%s: left %q, want %q", folder, left, want)
		}
	}
}
