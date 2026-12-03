package routeserver_test

import (
	"os"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

// TestMain runs the tests without syncing the files they write, see
// fileio.SkipSyncs.
func TestMain(m *testing.M) {
	fileio.SkipSyncs()
	os.Exit(m.Run())
}
