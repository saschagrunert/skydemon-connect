//go:build !windows

package plugin

import "github.com/saschagrunert/skydemon-connect/internal/charset"

// decodeANSI is b, text in Windows' ANSI code page, as UTF-8: elsewhere
// than on Windows, which tells the system's, Windows-1252's, the western
// one.
func decodeANSI(b []byte) string { return charset.Decode1252(b) }
