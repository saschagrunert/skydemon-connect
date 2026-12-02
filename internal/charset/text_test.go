package charset_test

import (
	"runtime"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
)

// A file Notepad saved as UTF-16, little or big endian, or as ANSI, which
// isn't UTF-8, reads as its text. ANSI is the system's code page: e.g. Ł
// on a Polish Windows, see TestDecodeANSI; elsewhere than on Windows,
// Windows-1252's £.
func TestDecodeText(t *testing.T) {
	t.Parallel()

	ansi := "£ukasz"
	if runtime.GOOS == "windows" {
		ansi = charset.DecodeANSI([]byte("\xA3ukasz"))
	}

	for _, tc := range []struct {
		name string
		data []byte
		want string
	}{
		{"UTF-8", []byte("Jürgen\r\n"), "Jürgen\r\n"},
		{"UTF-8 BOM", []byte("\xEF\xBB\xBFJürgen"), "Jürgen"},
		{"UTF-16 LE", []byte("\xFF\xFEJ\x00\xFC\x00r\x00\x3D\xD8\x00\xDE"), "Jür😀"},
		{"UTF-16 BE", []byte("\xFE\xFF\x00J\x00\xFC\x00r\x00"), "Jür"},
		{"UTF-16 odd byte", []byte("\xFF\xFEJ\x00r"), "J"},
		// Without a byte order mark, told by where its NULs are.
		{"UTF-16 LE, no BOM", []byte("k\x00e\x00y\x00\r\x00\n\x00"), "key\r\n"},
		{"UTF-16 BE, no BOM", []byte("\x00k\x00\xFC\x00y"), "küy"},
		{"Windows-1252", []byte("J\xFCrgen \x80"), "Jürgen €"},
		{"ANSI", []byte("\xA3ukasz"), ansi},
	} {
		if got := charset.DecodeText(tc.data); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}
	}
}

// UTF-16 has a byte order mark of its own, or a NUL; UTF-8's doesn't
// count.
func TestIsUTF16(t *testing.T) {
	t.Parallel()

	for text, want := range map[string]bool{
		"\xFF\xFE<":       true,
		"\xFE\xFF<":       true,
		"<\x00":           true,
		"\xEF\xBB\xBF<x>": false,
		"<x>":             false,
		"":                false,
	} {
		if got := charset.IsUTF16([]byte(text)); got != want {
			t.Errorf("%q: %v, want %v", text, got, want)
		}
	}
}
