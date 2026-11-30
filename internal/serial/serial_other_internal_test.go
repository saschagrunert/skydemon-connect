//go:build !windows

package serial

import (
	"errors"
	"io/fs"
	"path/filepath"
	"strings"
	"testing"
)

// A port that can't be opened is an error that names it.
func TestOpenPortFails(t *testing.T) {
	t.Parallel()

	name := filepath.Join(t.TempDir(), "missing", "ttyUSB0")

	port, err := openPort(name, 115200)
	if port != nil || !errors.Is(err, fs.ErrNotExist) ||
		!strings.HasPrefix(err.Error(), "open "+name) {
		t.Errorf("%v, %v", port, err)
	}
}
