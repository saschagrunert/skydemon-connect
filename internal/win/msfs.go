package win

import "strings"

// isMSFS reports whether path is an MSFS executable: FlightSimulator2024.exe,
// or FlightSimulator.exe of MSFS 2020, in any case and folder.
func isMSFS(path string) bool {
	// Split by hand: filepath only knows backslashes on Windows, and this
	// is tested everywhere.
	name := path[strings.LastIndexAny(path, `\/`)+1:]

	return strings.EqualFold(name, "FlightSimulator2024.exe") ||
		strings.EqualFold(name, "FlightSimulator.exe")
}

// isMSFS2024 reports whether path, an MSFS executable's, see isMSFS, is
// MSFS 2024's: FlightSimulator2024.exe, as Steam's is, or
// FlightSimulator.exe in its Microsoft Store package,
// Microsoft.Limitless_..., not MSFS 2020's, in any case. A
// FlightSimulator.exe without its folder isn't told as MSFS 2024's.
func isMSFS2024(path string) bool {
	i := strings.LastIndexAny(path, `\/`)
	name := path[i+1:]

	if strings.EqualFold(name, "FlightSimulator2024.exe") {
		return true
	}

	if !strings.EqualFold(name, "FlightSimulator.exe") || i < 0 {
		return false
	}

	for dir := range strings.FieldsFuncSeq(path[:i], func(r rune) bool { return r == '\\' || r == '/' }) {
		if len(dir) >= len(limitless) && strings.EqualFold(dir[:len(limitless)], limitless) {
			return true
		}
	}

	return false
}

// limitless starts the folder of MSFS 2024's Microsoft Store package.
const limitless = "Microsoft.Limitless"
