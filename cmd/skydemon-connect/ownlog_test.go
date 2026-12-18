package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/logfile"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// A start by MSFS with a wrong option logs it, its first line, as
// logfile.Other, replacing the one before, also while another copy runs,
// whose log it leaves alone, as it does the logs before; and says when
// it can't.
func TestLogUsage(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	logs := map[string]string{
		logfile.Name:     "the copy running\n",
		logfile.Previous: "a crashed run\n",
		logfile.Older:    "the run before\n",
	}
	testutil.WriteFiles(t, dir, logs)

	running, err := os.OpenFile(filepath.Join(dir, logfile.Name), os.O_APPEND|os.O_WRONLY, 0)
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = running.Close() }()

	if !logUsage("-baud is wrong", dir) ||
		!logUsage("-baud needs a whole number\n\n"+optionsHint(), dir) {
		t.Fatal("not logged")
	}

	got := testutil.ReadFile(t, dir, logfile.Other)
	if !strings.HasSuffix(got,
		"not started, an option in exe.xml is wrong: -baud needs a whole number\n") ||
		strings.Contains(got, "-baud is wrong") {
		t.Errorf("log %q", got)
	}

	for name, text := range logs {
		if got := testutil.ReadFile(t, dir, name); got != text {
			t.Errorf("%s %q, want %q", name, got, text)
		}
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

// Why a start by MSFS didn't start goes to logfile.Other, where it can.
func TestLogNotStarted(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()

	if !logNotStarted(tempDirTestText, dir) {
		t.Fatal("not logged")
	}

	got := testutil.ReadFile(t, dir, logfile.Other)
	if !strings.HasSuffix(got, "not started: "+tempDirTestText+"\n") {
		t.Errorf("log %q", got)
	}

	notADir := filepath.Join(dir, "file")

	err := os.WriteFile(notADir, nil, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	if logNotStarted("x", notADir) {
		t.Error("logged without a folder")
	}
}

// tempDirTestText is a reason not to start.
const tempDirTestText = "SkyDemonConnect is running from inside the zip"
