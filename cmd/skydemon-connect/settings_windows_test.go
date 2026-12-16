package main

import (
	"path/filepath"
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
