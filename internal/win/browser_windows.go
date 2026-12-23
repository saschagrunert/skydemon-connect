//go:build windows

package win

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"syscall"
	"unsafe"
)

var procAssocQueryStringW = syscall.NewLazyDLL("shlwapi.dll").NewProc("AssocQueryStringW")

const (
	// assocIsProtocol (ASSOCF_IS_PROTOCOL) has AssocQueryString take the
	// name for a protocol's, and find the program the user chose for it;
	// assocIgnoreUnknown (ASSOCF_INIT_IGNOREUNKNOWN) has it fail for a kind
	// of file without a program, for which it tells OpenWith.exe else;
	// assocExecutable (ASSOCSTR_EXECUTABLE) asks for its exe.
	assocIsProtocol    = 0x1000
	assocIgnoreUnknown = 0x400
	assocExecutable    = 2
	// maxExePath bounds the exe's path, in UTF-16 units.
	maxExePath = 1024
)

var errNoProgram = errors.New("AssocQueryString tells no program")

// BrowserExe is the exe of the default browser, the program of https.
func BrowserExe() (string, error) { return assocExe(assocIsProtocol, "https") }

// ProgramFor is the exe of the program that opens files of the extension
// ext, e.g. ".flightplan": an error where none is registered for it, or
// where its exe is gone, e.g. uninstalled since.
func ProgramFor(ext string) (string, error) {
	exe, err := assocExe(assocIgnoreUnknown, ext)
	if err != nil {
		return "", err
	}

	_, err = os.Stat(exe)
	if err != nil {
		return "", fmt.Errorf("%w for %s: %w", errNoProgram, ext, err)
	}

	return exe, nil
}

// assocExe is the exe of the program that opens name, a protocol or an
// extension, as flags say.
func assocExe(flags uintptr, name string) (string, error) {
	path := make([]uint16, maxExePath)
	size := uint32(maxExePath)

	r, _, _ := procAssocQueryStringW.Call(flags, assocExecutable,
		uintptr(unsafe.Pointer(UTF16Ptr(name))), 0,
		uintptr(unsafe.Pointer(&path[0])), uintptr(unsafe.Pointer(&size)))
	if r != 0 {
		//nolint:gosec // an HRESULT
		return "", fmt.Errorf("%w for %s: HRESULT %#x", errNoProgram, name, uint32(r))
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
