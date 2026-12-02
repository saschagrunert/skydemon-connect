package charset

import (
	"syscall"
	"unicode/utf16"
	"unsafe"
)

var (
	kernel32                = syscall.NewLazyDLL("kernel32.dll")
	procMultiByteToWideChar = kernel32.NewProc("MultiByteToWideChar")
)

const (
	// cpACP is Windows' CP_ACP, the ANSI code page of the system.
	cpACP = 0
	// mbErrInvalidChars is MB_ERR_INVALID_CHARS: a byte the code page
	// doesn't have fails the call, rather than turn into U+FFFD.
	mbErrInvalidChars = 0x8
)

// DecodeANSI is b, text in the ANSI code page of the system, e.g.
// Windows-1250 in Poland or Windows-1251 in Russia, as UTF-8: as MSFS
// writes a path that isn't UTF-8, and Notepad a file saved as "ANSI".
// Windows-1252, should the code page not hold b, e.g. with UTF-8 as the
// system's code page (65001), as Windows' beta option sets it, where the
// ü of a western file saved before would else read as U+FFFD.
func DecodeANSI(b []byte) string { return decode(cpACP, b) }

// decode is b, text in the code page codePage, as UTF-8; Windows-1252
// should the code page not hold it.
func decode(codePage uintptr, b []byte) string {
	if len(b) == 0 {
		return ""
	}

	// One UTF-16 unit for each byte at most.
	out := make([]uint16, len(b))

	n, _, _ := procMultiByteToWideChar.Call(codePage, mbErrInvalidChars,
		uintptr(unsafe.Pointer(&b[0])), uintptr(len(b)),
		uintptr(unsafe.Pointer(&out[0])), uintptr(len(out)))
	if n == 0 {
		return Decode1252(b)
	}

	return string(utf16.Decode(out[:n]))
}
