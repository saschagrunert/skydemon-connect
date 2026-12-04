package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/logfile"
)

// A start by MSFS with a wrong option logs it, its first line, to a log of
// its own, and says when it can't.
func TestLogUsage(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	if !logUsage("-baud needs a whole number\n\n"+optionsHint(), dir) {
		t.Fatal("not logged")
	}

	got, err := os.ReadFile(logfile.Own(dir))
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

	got, err := os.ReadFile(logfile.Own(dir))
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
