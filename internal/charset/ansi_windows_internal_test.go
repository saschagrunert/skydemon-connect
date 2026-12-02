//go:build windows

package charset

import (
	"syscall"
	"testing"
	"unicode/utf8"
)

// Text in a code page reads as its characters: Ł in Windows-1250, as on a
// Polish Windows, £ in Windows-1252. With UTF-8 as the code page, a byte
// it doesn't hold falls back to Windows-1252, not U+FFFD.
func TestDecodeCodePage(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		cp       uintptr
		in, want string
	}{
		{1250, "\xA3ukasz", "Łukasz"},
		{1252, "\xA3ukasz", "£ukasz"},
		{1251, "\xCF\xF0\xE8\xE2\xE5\xF2", "Привет"},
		{65001, "J\xFCrgen", "Jürgen"},
		{65001, "Łukasz", "Łukasz"},
		{1250, "", ""},
	} {
		if got := decode(tc.cp, []byte(tc.in)); got != tc.want {
			t.Errorf("%d %q: %q, want %q", tc.cp, tc.in, got, tc.want)
		}
	}
}

// DecodeANSI reads in the system's code page: valid UTF-8 in any, e.g. £
// on a western Windows, as CI runs.
func TestDecodeANSI(t *testing.T) {
	t.Parallel()

	acp, _, _ := syscall.NewLazyDLL("kernel32.dll").NewProc("GetACP").Call()

	got := DecodeANSI([]byte("\xA3ukasz"))
	if want := decode(acp, []byte("\xA3ukasz")); !utf8.ValidString(got) || got != want {
		t.Errorf("code page %d: %q, want %q", acp, got, want)
	}
}
