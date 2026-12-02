package plugin

import (
	"syscall"
	"unicode/utf16"
	"unsafe"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
)

var (
	kernel32                = syscall.NewLazyDLL("kernel32.dll")
	procMultiByteToWideChar = kernel32.NewProc("MultiByteToWideChar")
)

// cpACP is Windows' CP_ACP, the ANSI code page of the system.
const cpACP = 0

// decodeANSI is b, text in the ANSI code page of the system, e.g.
// Windows-1250 in Poland or Windows-1251 in Russia, as UTF-8: as MSFS
// writes a path that isn't UTF-8. Windows-1252, should Windows fail.
func decodeANSI(b []byte) string {
	if len(b) == 0 {
		return ""
	}

	// One UTF-16 unit for each byte at most.
	out := make([]uint16, len(b))

	n, _, _ := procMultiByteToWideChar.Call(cpACP, 0,
		uintptr(unsafe.Pointer(&b[0])), uintptr(len(b)),
		uintptr(unsafe.Pointer(&out[0])), uintptr(len(out)))
	if n == 0 {
		return charset.Decode1252(b)
	}

	return string(utf16.Decode(out[:n]))
}
