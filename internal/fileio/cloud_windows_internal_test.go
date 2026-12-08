//go:build windows

package fileio

import (
	"io/fs"
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"
)

// cloudInfo is a file's info of the Windows attributes.
type cloudInfo uint32

func (cloudInfo) Name() string       { return "route.flightplan" }
func (cloudInfo) Size() int64        { return 1 }
func (cloudInfo) Mode() fs.FileMode  { return 0 }
func (cloudInfo) ModTime() time.Time { return time.Time{} }
func (cloudInfo) IsDir() bool        { return false }

func (c cloudInfo) Sys() any {
	return &syscall.Win32FileAttributeData{FileAttributes: uint32(c)}
}

// A file OneDrive keeps in the cloud, of any of the attributes that tell
// it, is in the cloud; one on the disk, as a file just written, isn't.
func TestInCloud(t *testing.T) {
	t.Parallel()

	for attrs, want := range map[uint32]bool{
		0:                                  false,
		syscall.FILE_ATTRIBUTE_ARCHIVE:     false,
		attributeOffline:                   true,
		attributeRecallOnOpen:              true,
		attributeRecallOnDataAccess | 0x20: true,
	} {
		if got := InCloud(cloudInfo(attrs)); got != want {
			t.Errorf("%#x: %v", attrs, got)
		}
	}

	path := filepath.Join(t.TempDir(), "route.flightplan")

	err := os.WriteFile(path, []byte("x"), 0o600)
	if err != nil {
		t.Fatal(err)
	}

	info, err := os.Stat(path)
	if err != nil || InCloud(info) {
		t.Errorf("on the disk: %v", err)
	}
}
