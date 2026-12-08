//go:build !windows

package fileio

import "io/fs"

// fileAttributes are the Windows attributes of the file of info: none
// elsewhere.
func fileAttributes(fs.FileInfo) uint32 { return 0 }
