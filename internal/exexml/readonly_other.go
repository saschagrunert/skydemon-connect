//go:build !windows

package exexml

// readOnly reports whether path is read-only in a way that stops it from
// being replaced: elsewhere than on Windows, renaming over it works.
func readOnly(string) bool { return false }
