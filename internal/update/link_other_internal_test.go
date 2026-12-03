//go:build !windows

package update

import (
	"os"
	"testing"
)

// linkFolder makes link a link to the folder target: a symbolic link,
// which Go takes for no folder, as it takes a junction on Windows.
func linkFolder(t *testing.T, target, link string) {
	t.Helper()

	err := os.Symlink(target, link)
	if err != nil {
		t.Fatal(err)
	}
}
