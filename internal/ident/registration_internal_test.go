package ident

import "testing"

// A registration keeps ASCII letters, digits and dashes inside, in
// capitals; its plain form, which registrations are matched by, only the
// letters and digits.
func TestRegistration(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ in, want, plain string }{
		{"D-EXXX", "D-EXXX", "DEXXX"},
		{" d-exxx ", "D-EXXX", "DEXXX"},
		{"D EXXX", "DEXXX", "DEXXX"},
		{"-n123ab-", "N123AB", "N123AB"},
		{"G.ÄBCD/1", "GBCD1", "GBCD1"},
		{"--", "", ""},
		{"", "", ""},
	} {
		if got := Registration(tc.in); got != tc.want {
			t.Errorf("Registration(%q) = %q, want %q", tc.in, got, tc.want)
		}

		if got := PlainRegistration(tc.in); got != tc.plain {
			t.Errorf("PlainRegistration(%q) = %q, want %q", tc.in, got, tc.plain)
		}
	}
}

// A Mode S address is six hex digits, in capitals; 000000 is none.
func TestHexCode(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ in, want string }{
		{"3c4b21", "3C4B21"},
		{" 3C4B21 ", "3C4B21"},
		{"000000", ""},
		{"3C4B2", ""},
		{"3C4B211", ""},
		{"3C4B2G", ""},
		{"", ""},
	} {
		if got := HexCode(tc.in); got != tc.want {
			t.Errorf("HexCode(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}
