//go:build windows

package fileio

import (
	"fmt"
	"syscall"
	"unsafe"
)

var (
	kernel32 = syscall.NewLazyDLL("kernel32.dll")

	procGetFileInformationByHandleEx = kernel32.NewProc("GetFileInformationByHandleEx")
)

const (
	// fileAttributeTagInfo is FILE_INFO_BY_HANDLE_CLASS's
	// FileAttributeTagInfo.
	fileAttributeTagInfo = 9
	// reparseTagNameSurrogate is the bit of a reparse tag of a link to
	// another file or folder, e.g. a junction or a symbolic link, unlike
	// OneDrive's own, see IsReparseTagNameSurrogate.
	reparseTagNameSurrogate = 0x20000000
)

// attributeTagInfo is FILE_ATTRIBUTE_TAG_INFO.
type attributeTagInfo struct {
	attributes uint32
	reparseTag uint32
}

// HoldDir opens the folder at path, itself, not where a link there
// leads, and keeps it open, shared to read and write, not to delete,
// until release is called: meanwhile it can't be moved, renamed or
// deleted, so that path stays that folder, not one swapped in for it,
// e.g. a junction, while files are made, moved or deleted in it. A link
// at path, e.g. a junction, or what isn't a folder, is an error that is
// ErrNotDir.
func HoldDir(path string) (func(), error) {
	p, err := syscall.UTF16PtrFromString(longPath(path))
	if err != nil {
		return nil, fmt.Errorf("hold %s: %w", path, err)
	}

	h, err := syscall.CreateFile(p, syscall.GENERIC_READ,
		syscall.FILE_SHARE_READ|syscall.FILE_SHARE_WRITE, nil, syscall.OPEN_EXISTING,
		syscall.FILE_FLAG_BACKUP_SEMANTICS|syscall.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		return nil, fmt.Errorf("hold %s: %w", path, err)
	}

	var info attributeTagInfo

	r, _, err := procGetFileInformationByHandleEx.Call(uintptr(h), fileAttributeTagInfo,
		uintptr(unsafe.Pointer(&info)), unsafe.Sizeof(info))

	switch {
	case r == 0:
		_ = syscall.CloseHandle(h)

		return nil, fmt.Errorf("hold %s: %w", path, err)
	case info.attributes&syscall.FILE_ATTRIBUTE_DIRECTORY == 0,
		info.attributes&syscall.FILE_ATTRIBUTE_REPARSE_POINT != 0 &&
			info.reparseTag&reparseTagNameSurrogate != 0:
		_ = syscall.CloseHandle(h)

		return nil, fmt.Errorf("%s %w", path, ErrNotDir)
	}

	return func() { _ = syscall.CloseHandle(h) }, nil
}
