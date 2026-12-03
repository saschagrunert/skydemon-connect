package fileio

import "strings"

// Reserved reports whether name, a file's name without its extension, is
// a device's on Windows, in any case, so that no file can have it, also
// with an extension, e.g. CON.txt: CON, PRN, AUX, NUL, CONIN$, CONOUT$,
// and COM and LPT with 1 to 9 or the superscript digits 1 to 3, which
// Windows takes for them too.
func Reserved(name string) bool {
	switch name = strings.ToUpper(name); name {
	case "CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$":
		return true
	}

	n, ok := strings.CutPrefix(name, "COM")
	if !ok {
		n, ok = strings.CutPrefix(name, "LPT")
	}

	return ok && ((len(n) == 1 && n[0] >= '1' && n[0] <= '9') ||
		n == "¹" || n == "²" || n == "³")
}
