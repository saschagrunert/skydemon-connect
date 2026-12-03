//go:build windows

package update

import (
	"os/exec"
	"testing"
)

// linkFolder makes link a junction to the folder target, which any user
// may make, unlike a symbolic link.
func linkFolder(t *testing.T, target, link string) {
	t.Helper()

	//nolint:gosec // the test's own folders
	out, err := exec.CommandContext(t.Context(), "cmd", "/c", "mklink", "/J", link, target).
		CombinedOutput()
	if err != nil {
		t.Skipf("mklink: %v: %s", err, out)
	}
}
