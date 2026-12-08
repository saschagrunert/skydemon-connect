//go:build windows

package fileio

import (
	"io/fs"
	"syscall"
)

// fileAttributes are the Windows attributes of the file of info, 0 for an
// info that doesn't have them.
func fileAttributes(info fs.FileInfo) uint32 {
	if d, ok := info.Sys().(*syscall.Win32FileAttributeData); ok {
		return d.FileAttributes
	}

	return 0
}
