//go:build windows

package fileio

import (
	"fmt"
	"os"
	"path/filepath"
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

// heldDir is the folder at path that holdDir opened, itself, not where
// a link there leads, and keeps open, shared to read and write, not to
// delete, until release is called: meanwhile it can't be moved, renamed
// or deleted, so that path stays that folder, not one swapped in for it,
// e.g. a junction, while files are made, moved or deleted in it. A link
// at path, e.g. a junction, or what isn't a folder, is an error that is
// ErrNotDir.
type heldDir struct {
	h syscall.Handle
}

func holdDir(path string) (*heldDir, error) {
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

	d := &heldDir{h: h}

	err = d.still()
	if err != nil {
		d.release()

		return nil, fmt.Errorf("hold %s: %w", path, err)
	}

	return d, nil
}

func (d *heldDir) release() { _ = syscall.CloseHandle(d.h) }

// still returns ErrNotDir if the folder held isn't one, or became a
// link, e.g. a junction made of it while empty by one who may add files
// to it: its attributes may change while it is held.
func (d *heldDir) still() error {
	info, err := attributesOf(d.h)

	switch {
	case err != nil:
		return err
	case info.attributes&syscall.FILE_ATTRIBUTE_DIRECTORY == 0, info.link():
		return ErrNotDir
	}

	return nil
}

// same returns ErrNotDir unless root, opened by path, is the folder
// held: the same volume and file ID. os.OpenRoot follows a link at path,
// which the folder held isn't, so one made of it in between leads root
// elsewhere.
func (d *heldDir) same(root *os.Root) error {
	f, err := root.Open(".")
	if err != nil {
		return err
	}

	defer func() { _ = f.Close() }()

	var held, opened syscall.ByHandleFileInformation

	err = syscall.GetFileInformationByHandle(d.h, &held)
	if err == nil {
		err = syscall.GetFileInformationByHandle(syscall.Handle(f.Fd()), &opened)
	}

	switch {
	case err != nil:
		return fmt.Errorf("same folder: %w", err)
	case held.VolumeSerialNumber != opened.VolumeSerialNumber,
		held.FileIndexHigh != opened.FileIndexHigh, held.FileIndexLow != opened.FileIndexLow:
		return ErrNotDir
	}

	return nil
}

// placeHeld puts the new file tmp at name in h's folder, unless there
// is a file: moved there by path without replacing, as placeNew does,
// which Windows refuses at once if name exists, once the folder was
// found still to be the one held. A link through h's root, then the
// removal of tmp, would leave a second name of the file where Microsoft
// Defender holds tmp open for a moment; the move leaves none.
func placeHeld(h *Held, tmp, name string) error {
	return placeNew(filepath.Join(h.path, tmp), filepath.Join(h.path, name))
}

// fileReadAttributes is FILE_READ_ATTRIBUTES.
const fileReadAttributes = 0x80

// IsLink reports whether the file or folder at path, itself, is a link
// to another, e.g. a junction or a symbolic link: a reparse point that
// is a name surrogate, unlike OneDrive's own, which aren't.
func IsLink(path string) (bool, error) {
	p, err := syscall.UTF16PtrFromString(longPath(path))
	if err != nil {
		return false, fmt.Errorf("%s: %w", path, err)
	}

	h, err := syscall.CreateFile(
		p,
		fileReadAttributes,
		syscall.FILE_SHARE_READ|syscall.FILE_SHARE_WRITE|syscall.FILE_SHARE_DELETE,
		nil,
		syscall.OPEN_EXISTING,
		syscall.FILE_FLAG_BACKUP_SEMANTICS|syscall.FILE_FLAG_OPEN_REPARSE_POINT,
		0,
	)
	if err != nil {
		return false, fmt.Errorf("%s: %w", path, err)
	}

	defer func() { _ = syscall.CloseHandle(h) }()

	info, err := attributesOf(h)
	if err != nil {
		return false, fmt.Errorf("%s: %w", path, err)
	}

	return info.link(), nil
}

// attributesOf is the attributes and reparse tag of the file open as h.
func attributesOf(h syscall.Handle) (attributeTagInfo, error) {
	var info attributeTagInfo

	r, _, err := procGetFileInformationByHandleEx.Call(uintptr(h), fileAttributeTagInfo,
		uintptr(unsafe.Pointer(&info)), unsafe.Sizeof(info))
	if r == 0 {
		return info, fmt.Errorf("attributes: %w", err)
	}

	return info, nil
}

// link reports whether the file is a link to another, see IsLink.
func (info attributeTagInfo) link() bool {
	return info.attributes&syscall.FILE_ATTRIBUTE_REPARSE_POINT != 0 &&
		info.reparseTag&reparseTagNameSurrogate != 0
}
