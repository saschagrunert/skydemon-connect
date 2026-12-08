//go:build !windows

package fileio

import (
	"os"
	"testing"
)

// Elsewhere than on Windows, no file is in the cloud.
func TestInCloud(t *testing.T) {
	t.Parallel()

	info, err := os.Stat(".")
	if err != nil || InCloud(info) {
		t.Errorf("in the cloud: %v", err)
	}
}
