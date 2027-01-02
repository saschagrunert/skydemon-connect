//go:build windows

package win

import (
	"fmt"
	"syscall"
	"unsafe"
)

var procRtlGetVersion = syscall.NewLazyDLL("ntdll.dll").NewProc("RtlGetVersion")

// windows11Build is the first build of Windows 11, which calls itself 10.0 as
// Windows 10 does.
const windows11Build = 22000

// osVersionInfo is RTL_OSVERSIONINFOW.
type osVersionInfo struct {
	size, major, minor, build, platform uint32
	servicePack                         [128]uint16
}

// Version is which Windows runs, e.g. "Windows 11, build 26100", "" where it
// doesn't tell: RtlGetVersion tells it also a program without a manifest that
// names it.
func Version() string {
	info := osVersionInfo{size: uint32(unsafe.Sizeof(osVersionInfo{}))}

	status, _, _ := procRtlGetVersion.Call(uintptr(unsafe.Pointer(&info)))
	if status != 0 {
		return ""
	}

	name := fmt.Sprintf("Windows %d", info.major)
	if info.build >= windows11Build {
		name = "Windows 11"
	}

	return fmt.Sprintf("%s, build %d", name, info.build)
}
