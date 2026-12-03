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
