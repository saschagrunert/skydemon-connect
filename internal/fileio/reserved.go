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

// badRunes can't be in a Windows file's name, nor can a control
// character.
const badRunes = `<>:"/\|?*`

// SafeName is name as a Windows file's name can hold it: a control
// character, DEL, which is one too and shows as nothing, or one of
// badRunes, as "_"; without the spaces at its start, nor the dots and
// spaces Windows drops at its end; with a "_" before a name Windows keeps
// for a device before its first dot, e.g. CON.x, see Reserved. It may be
// "", for a caller to name.
func SafeName(name string) string {
	safe := strings.Map(func(r rune) rune {
		if r < ' ' || r == 0x7f || strings.ContainsRune(badRunes, r) {
			return '_'
		}

		return r
	}, name)

	safe = strings.TrimRight(strings.TrimSpace(safe), ". ")

	device, _, _ := strings.Cut(safe, ".")
	if safe != "" && Reserved(strings.TrimRight(device, " ")) {
		return "_" + safe
	}

	return safe
}
