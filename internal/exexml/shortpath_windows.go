//go:build windows

package exexml

import "github.com/saschagrunert/skydemon-connect/internal/win"

// shortPath is Windows' short name of path, see win.ShortPath.
func shortPath(path string) (string, error) {
	return win.ShortPath(path)
}
