//go:build !windows

package fileio

// busy reports whether err is a file another program has open for a
// moment. Elsewhere than on Windows, renaming over an open file works.
func busy(error) bool { return false }

// InUse reports whether err is a file or folder another program has open
// in a way that keeps it from being opened now. Elsewhere than on
// Windows, none does.
func InUse(error) bool { return false }
