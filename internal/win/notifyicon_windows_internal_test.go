//go:build windows

package win

import (
	"slices"
	"testing"
	"unicode/utf16"
)

func TestCopyUTF16(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name string
		in   string
		size int
		want []uint16
	}{
		{"fits", "ab", 4, []uint16{'a', 'b', 0, 0}},
		{"exact", "abc", 4, []uint16{'a', 'b', 'c', 0}},
		{"truncated", "abcdef", 4, []uint16{'a', 'b', 'c', 0}},
		{"empty", "", 2, []uint16{0, 0}},
		{"NUL inside", "a\x00b", 3, []uint16{0, 0, 0}},
		// U+1F6E9 (small airplane) is the pair D83D DEE9.
		{"pair fits", "a\U0001F6E9", 4, []uint16{'a', 0xD83D, 0xDEE9, 0}},
		{"pair cut", "ab\U0001F6E9", 4, []uint16{'a', 'b', 0, 0}},
		{"pair before cut", "a\U0001F6E9b", 4, []uint16{'a', 0xD83D, 0xDEE9, 0}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			dst := make([]uint16, tc.size)
			for i := range dst {
				dst[i] = 'x' // stale content must be cleared
			}

			CopyUTF16(dst, tc.in)

			if !slices.Equal(dst, tc.want) {
				t.Errorf("got %x, want %x (%q)", dst, tc.want, string(utf16.Decode(dst)))
			}
		})
	}
}
