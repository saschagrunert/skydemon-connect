//go:build !windows

package charset_test

import (
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/charset"
)

// Elsewhere than on Windows, ANSI is Windows-1252: £ for Polish Ł.
func TestDecodeANSI(t *testing.T) {
	t.Parallel()

	for in, want := range map[string]string{"": "", "\xA3ukasz": "£ukasz", "J\xFCrgen": "Jürgen"} {
		if got := charset.DecodeANSI([]byte(in)); got != want {
			t.Errorf("%q: %q, want %q", in, got, want)
		}
	}
}
