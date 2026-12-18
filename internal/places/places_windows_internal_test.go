//go:build windows

package places

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// Places another program has open for a moment, e.g. a virus scanner
// checking them after an update, are read all the same.
func TestLoadWhileInUse(t *testing.T) {
	t.Parallel()

	path := filepath.Join(t.TempDir(), "places.bin.gz")

	err := os.WriteFile(path, written(t, []Place{place("Testhausen", 50, 8)}), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	letGo := testutil.Hold(t, path)
	timer := time.AfterFunc(200*time.Millisecond, letGo)

	defer timer.Stop()

	p, err := Load(path)
	if err != nil || p.Len() != 1 {
		t.Errorf("%v, %+v", err, p)
	}
}
