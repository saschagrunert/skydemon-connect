//go:build windows

package win

import (
	"context"
	"errors"
	"fmt"
	"os/exec"
	"syscall"
	"unsafe"
)

var procAssocQueryStringW = syscall.NewLazyDLL("shlwapi.dll").NewProc("AssocQueryStringW")

const (
	// assocIsProtocol (ASSOCF_IS_PROTOCOL) has AssocQueryString take the
	// name for a protocol's, and find the program the user chose for it;
	// assocExecutable (ASSOCSTR_EXECUTABLE) asks for its exe.
	assocIsProtocol = 0x1000
	assocExecutable = 2
	// maxExePath bounds the exe's path, in UTF-16 units.
	maxExePath = 1024
)

var errNoBrowser = errors.New("AssocQueryString tells no browser")

// BrowserExe is the exe of the default browser, the program of https.
func BrowserExe() (string, error) {
	path := make([]uint16, maxExePath)
	size := uint32(maxExePath)

	r, _, _ := procAssocQueryStringW.Call(assocIsProtocol, assocExecutable,
		uintptr(unsafe.Pointer(UTF16Ptr("https"))), 0,
		uintptr(unsafe.Pointer(&path[0])), uintptr(unsafe.Pointer(&size)))
	if r != 0 {
		//nolint:gosec // an HRESULT
		return "", fmt.Errorf("%w: HRESULT %#x", errNoBrowser, uint32(r))
	}

	return syscall.UTF16ToString(path), nil
}

// Start starts exe with args, without waiting for it.
func Start(exe string, args ...string) error {
	//nolint:gosec // the user's own browser, see BrowserExe
	cmd := exec.CommandContext(context.Background(), exe, args...)

	err := cmd.Start()
	if err != nil {
		return fmt.Errorf("start %s: %w", exe, err)
	}

	// Not waited for: only its handle is let go of.
	_ = cmd.Process.Release()

	return nil
}
