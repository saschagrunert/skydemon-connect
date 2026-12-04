package fileio

import "testing"

func TestReserved(t *testing.T) {
	t.Parallel()

	for name, want := range map[string]bool{
		"CON": true, "con": true, "Nul": true, "COM1": true, "lpt9": true,
		"CONIN$": true, "COM²": true, "COM0": false, "COM10": false,
		"CONSOLE": false, "": false, "AUX1": false,
	} {
		if got := Reserved(name); got != want {
			t.Errorf("%q: %v, want %v", name, got, want)
		}
	}
}

// What a Windows file's name can't hold, also DEL, is "_"; the dots and
// spaces Windows drops are gone; a device's name gets a "_" before it.
func TestSafeName(t *testing.T) {
	t.Parallel()

	for name, want := range map[string]string{
		"EDDK-EDDM":          "EDDK-EDDM",
		`a/b\c:d*e?f"g<h>i|`: "a_b_c_d_e_f_g_h_i_",
		"tab\there\x7fdel":   "tab_here_del",
		"  spaced. . ":       "spaced",
		"CON":                "_CON",
		"con .txt":           "_con .txt",
		"COM1.x (D-EXXX)":    "_COM1.x (D-EXXX)",
		"CONSOLE":            "CONSOLE",
		" . ":                "",
		"":                   "",
	} {
		if got := SafeName(name); got != want {
			t.Errorf("%q: %q, want %q", name, got, want)
		}
	}
}
