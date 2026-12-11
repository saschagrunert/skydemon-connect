package charset_test

import (
	"bytes"
	"runtime"
	"strings"
	"testing"
	"unicode/utf8"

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
		// A stray NUL, as a save cut short leaves, is no UTF-16.
		{"stray NUL", []byte("udp=192.168.1.5\r\nroutes=D:\\Routes\r\n\x00"), "udp=192.168.1.5\r\nroutes=D:\\Routes\r\n"},
		// UTF-8 with a byte that isn't, of a hand edit: all of it is read
		// in the ANSI code page, as text of it may look like UTF-8 in part.
		{"UTF-8 and ANSI", []byte("Zürich K\xF6ln"), charset.DecodeANSI([]byte("Zürich K\xF6ln"))},
	} {
		if got := charset.DecodeText(tc.data); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}
	}
}

// UTF-16 has a byte order mark of its own, or NULs at one in four of its
// even or odd bytes but its last; a stray NUL, a block of them at the end,
// or UTF-8's byte order mark, doesn't count.
func TestIsUTF16(t *testing.T) {
	t.Parallel()

	block := strings.Repeat("\x00", 4<<10)

	for text, want := range map[string]bool{
		"\xFF\xFE<":               true,
		"\xFE\xFF<":               true,
		"u\x00d\x00p\x00":         true,
		"\x00u\x00d\x00p":         true,
		"u\x00d\x00p\x00" + block: true,
		"<\x00":                   false,
		"udp=auto\r\n\x00":        false,
		"udp=auto\r\n" + block:    false,
		"off\r\n" + block:         false,
		"a\x00\x00b":              false,
		"A\x00B":                  false,
		"A\x00B\x00":              false,
		"A\x00B\x00C":             true,
		"udp=a\x00\r\n":           false,
		"x=1\x00\r\n":             false,
		// Two stray NULs in a long text: too few of its bytes.
		"\x00x\x00" + strings.Repeat("udp=auto\r\n", 4): false,
		"\xEF\xBB\xBF<x>": false,
		"<x>":             false,
		"":                false,
	} {
		if got := charset.IsUTF16([]byte(text)); got != want {
			t.Errorf("%.20q: %v, want %v", text, got, want)
		}
	}

	// Its byte order by its NULs without those at the end, which would
	// tie them here.
	if got := charset.DecodeText([]byte("\x00AB\x00\x00CD\x00")); got != "A\u4200C\u4400" {
		t.Errorf("with a NUL at the end: %q", got)
	}

	// Read without the block, as UTF-8 or as UTF-16 little endian.
	for text, want := range map[string]string{
		"off\r\n" + block:                     "off\r\n",
		"o\x00f\x00f\x00\r\x00\n\x00" + block: "off\r\n",
	} {
		if got := charset.DecodeText([]byte(text)); got != want {
			t.Errorf("%.20q: %q, want %q", text, got, want)
		}
	}
}

// gbk is a stand-in for Windows-936's decode: the two characters of
// "air route", bytes 0xBA 0xBD 0xC2 0xB7, of which 0xC2 0xB7 is also
// UTF-8's ·.
func gbk(b []byte) string {
	return strings.ReplaceAll(string(b), "\xBA\xBD\xC2\xB7", "\u822a\u8def")
}

// cp1251 is a stand-in for Windows-1251's decode, of Cyrillic: its
// letters, and Ukrainian's і.
func cp1251(b []byte) string {
	var out strings.Builder

	for _, c := range b {
		switch {
		case c >= 0xC0:
			out.WriteRune('\u0410' + rune(c-0xC0))
		case c == 0xB3:
			out.WriteRune('\u0456')
		default:
			out.WriteByte(c)
		}
	}

	return out.String()
}

// Text in the ANSI code page is read in it whole, also where a part of it
// looks like UTF-8: the Рі of Рівне in Windows-1251, D0 B3, is UTF-8's г,
// and a pair of Windows-936 may be such too.
func TestDecodeTextCodePage(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name     string
		text     string
		fallback func([]byte) string
		want     string
	}{
		{
			"Windows-1251", "routes=D:\\\xD0\xB3\xE2\xED\xE5\\Routes", cp1251,
			"routes=D:\\\u0420\u0456\u0432\u043d\u0435\\Routes",
		},
		{"Windows-936", "routes=D:\\\xBA\xBD\xC2\xB7", gbk, "routes=D:\\\u822a\u8def"},
		{"UTF-8", "name=Zürich", gbk, "name=Zürich"},
	} {
		if got := charset.DecodeTextWith([]byte(tc.text), tc.fallback); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}
	}
}

// Whatever a file holds, it reads as UTF-8, and one in UTF-8 without a
// NUL as it is. The seeds run with go test as any test; go test -fuzz
// runs them further, which CI doesn't.
func FuzzDecodeText(f *testing.F) {
	for _, seed := range []string{
		"udp=auto\r\n", "\xFF\xFEu\x00d\x00p\x00", "\xFE\xFF\x00u\x00d", "Mötley £\xA3",
		"x\x00y", "\xEF\xBB\xBFname=Zürich", "", "\xC3",
	} {
		f.Add([]byte(seed))
	}

	f.Fuzz(func(t *testing.T, b []byte) {
		got := charset.DecodeText(b)
		if !utf8.ValidString(got) {
			t.Errorf("%q: %q", b, got)
		}

		if utf8.Valid(b) && !charset.IsUTF16(b) && !bytes.ContainsRune(b, 0) &&
			!bytes.HasPrefix(b, []byte("\xEF\xBB\xBF")) && got != string(b) {
			t.Errorf("%q: %q", b, got)
		}
	})
}
