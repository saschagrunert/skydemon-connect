package fileio

import (
	"os"
	"time"
)

// Rename renames the file or folder at src to dst, as os.Rename does, but
// tries again, as Write does, while another program, e.g. a virus scanner
// checking a folder just made, has it or a file in it open for a moment:
// for about a second, before it fails.
func Rename(src, dst string) error {
	return replace(src, dst, replaceTries, os.Rename, busy, time.Sleep)
}
