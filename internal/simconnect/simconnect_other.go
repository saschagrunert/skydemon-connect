//go:build !windows || !amd64

package simconnect

import (
	"context"
	"errors"
	"log"
	"runtime"
)

// errUnsupported is reported where SimConnect can't be used: elsewhere
// than on Windows, and on Windows of another architecture than amd64,
// e.g. a build for arm64, whose calls into SimConnect.dll the bindings
// don't make, see simconnect_windows.go.
var errUnsupported = unsupported(runtime.GOOS)

// errNotAMD64 and errNotWindows are errUnsupported of Windows of another
// architecture, and of another system.
var (
	errNotAMD64   = errors.New("SimConnect needs the 64-bit x86 build of SkyDemonConnect")
	errNotWindows = errors.New("SimConnect is only available on Windows; use -demo")
)

// unsupported is errUnsupported of the system goos.
func unsupported(goos string) error {
	if goos == "windows" {
		return errNotAMD64
	}

	return errNotWindows
}

// Run reports through h.Failed that SimConnect can't be used here, see
// errUnsupported, and waits until ctx is done, as the Windows Run does.
func Run(ctx context.Context, l *log.Logger, h Handlers) {
	l.Printf("simconnect: %v", errUnsupported)
	h.Failed(errUnsupported)
	<-ctx.Done()
}
