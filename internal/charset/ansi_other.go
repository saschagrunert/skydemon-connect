//go:build !windows

package charset

// DecodeANSI is b, text in Windows' ANSI code page, as UTF-8: elsewhere
// than on Windows, which tells the system's, Windows-1252's, the western
// one.
func DecodeANSI(b []byte) string { return Decode1252(b) }
