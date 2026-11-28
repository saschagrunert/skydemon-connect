//go:build windows

package exexml

import "os"

// readOnly reports whether path has the read-only attribute, which Go
// shows as a mode without write permission. Replacing such a file fails
// with access denied, which fileio.Write would retry as busy.
func readOnly(path string) bool {
	info, err := os.Stat(path)

	return err == nil && info.Mode().Perm()&0o200 == 0
}
