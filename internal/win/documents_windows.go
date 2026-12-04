//go:build windows

package win

import (
	"errors"
	"fmt"
	"syscall"
	"unsafe"
)

var errNoKnownFolder = errors.New("known folder not found")

var (
	shell32 = syscall.NewLazyDLL("shell32.dll")
	ole32   = syscall.NewLazyDLL("ole32.dll")

	procSHGetKnownFolderPath = shell32.NewProc("SHGetKnownFolderPath")
	procCoTaskMemFree        = ole32.NewProc("CoTaskMemFree")
)

// The known folders' IDs, in parts: FOLDERID_Documents,
// {FDD39AD0-238F-46AF-ADB4-6C85480369C7}, FOLDERID_Downloads,
// {374DE290-123F-4565-9164-39C4925E467B}, and FOLDERID_Desktop,
// {B4BFCC3A-DB2C-424C-B029-7FE99A87C641}.
const (
	documentsData1 = 0xFDD39AD0
	documentsData2 = 0x238F
	documentsData3 = 0x46AF
	downloadsData1 = 0x374DE290
	downloadsData2 = 0x123F
	downloadsData3 = 0x4565
	desktopData1   = 0xB4BFCC3A
	desktopData2   = 0xDB2C
	desktopData3   = 0x424C
)

// Documents is the user's Documents folder, wherever it is: OneDrive and
// folder redirection move it away from the profile.
func Documents() (string, error) {
	return knownFolder("Documents", syscall.GUID{
		Data1: documentsData1, Data2: documentsData2, Data3: documentsData3,
		Data4: [8]byte{0xAD, 0xB4, 0x6C, 0x85, 0x48, 0x03, 0x69, 0xC7},
	})
}

// Downloads is the user's Downloads folder, wherever it is, as Documents.
func Downloads() (string, error) {
	return knownFolder("Downloads", syscall.GUID{
		Data1: downloadsData1, Data2: downloadsData2, Data3: downloadsData3,
		Data4: [8]byte{0x91, 0x64, 0x39, 0xC4, 0x92, 0x5E, 0x46, 0x7B},
	})
}

// Desktop is the user's Desktop, wherever it is, as Documents.
func Desktop() (string, error) {
	return knownFolder("Desktop", syscall.GUID{
		Data1: desktopData1, Data2: desktopData2, Data3: desktopData3,
		Data4: [8]byte{0xB0, 0x29, 0x7F, 0xE9, 0x9A, 0x87, 0xC6, 0x41},
	})
}

// knownFolder is the path of the known folder id, named name for errors.
func knownFolder(name string, id syscall.GUID) (string, error) {
	var p *uint16

	r, _, _ := procSHGetKnownFolderPath.Call(uintptr(unsafe.Pointer(&id)), 0, 0,
		uintptr(unsafe.Pointer(&p)))

	// The path is allocated even on failure, and freed by the caller.
	defer func() { _, _, _ = procCoTaskMemFree.Call(uintptr(unsafe.Pointer(p))) }()

	if r != 0 {
		return "", fmt.Errorf("%w: %s: SHGetKnownFolderPath failed with %#x",
			errNoKnownFolder, name, r)
	}

	return utf16PtrToString(p), nil
}

// utf16PtrToString reads the NUL-terminated string at p.
func utf16PtrToString(p *uint16) string {
	n := 0
	for ptr := unsafe.Pointer(p); *(*uint16)(ptr) != 0; n++ {
		ptr = unsafe.Add(ptr, unsafe.Sizeof(*p))
	}

	return syscall.UTF16ToString(unsafe.Slice(p, n))
}
