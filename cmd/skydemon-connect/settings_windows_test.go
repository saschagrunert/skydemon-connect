package main

import (
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/settingsfile"
	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// Settings another program has open for a moment as SkyDemonConnect
// starts, e.g. a virus scanner, are used all the same.
func TestConfigureWhileInUse(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path := filepath.Join(dir, settingsfile.Name)
	testutil.WriteFile(t, path, "udp=192.168.1.23\n")

	base, _, err := parseFlags(nil)
	if err != nil {
		t.Fatal(err)
	}

	letGo := testutil.Hold(t, path)
	timer := time.AfterFunc(200*time.Millisecond, letGo)

	defer timer.Stop()

	if c := configure(&base, dir); c.udp != "192.168.1.23" {
		t.Errorf("udp %q, notes %q", c.udp, c.notes)
	}
}

// Saving waits as reading does for settings another program has open for
// a moment, e.g. right after OK's own write of them.
func TestSaveWhileInUse(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path := filepath.Join(dir, settingsfile.Name)
	testutil.WriteFile(t, path, "udp=192.168.1.23\n")

	letGo := testutil.Hold(t, path)
	timer := time.AfterFunc(200*time.Millisecond, letGo)

	defer timer.Stop()

	s := newLiveSettings(flags(t), dir, testutil.Log(t))

	err := s.save(settingsfile.Setting{Name: optUDP, Value: "192.168.1.42"})
	if err != nil {
		t.Fatal(err)
	}

	if text := testutil.ReadFile(t, path); !strings.Contains(text, "udp=192.168.1.42") {
		t.Errorf("settings %q", text)
	}
}
