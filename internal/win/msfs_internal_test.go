package win

import "testing"

func TestIsMSFS(t *testing.T) {
	t.Parallel()

	for path, want := range map[string]bool{
		`C:\XboxGames\Microsoft Flight Simulator 2024\Content\FlightSimulator2024.exe`: true,
		`D:\Steam\steamapps\common\MSFS2024\FLIGHTSIMULATOR2024.EXE`:                   true,
		`C:\Program Files\WindowsApps\Microsoft.Limitless\FlightSimulator.exe`:         true,
		`C:\Windows\explorer.exe`:                false,
		`C:\Flight Simulator Tools\launcher.exe`: false,
		"":                                       false,
		`C:\XboxGames\Microsoft Flight Simulator 2024\Co`: false,
		`C:\Tools\FlightSimulatorHelper.exe`:              false,
		`C:\Tools\flightsimulator2024.exe.bak`:            false,
		`FlightSimulator2024.exe`:                         true,
	} {
		if got := isMSFS(path); got != want {
			t.Errorf("isMSFS(%q) = %v, want %v", path, got, want)
		}
	}
}

// Only MSFS 2024's: Steam's FlightSimulator2024.exe, and the Store's
// FlightSimulator.exe in its package, not MSFS 2020's.
func TestIsMSFS2024(t *testing.T) {
	t.Parallel()

	for path, want := range map[string]bool{
		`D:\Steam\steamapps\common\MSFS2024\FlightSimulator2024.exe`:                                        true,
		`FLIGHTSIMULATOR2024.EXE`:                                                                           true,
		`C:\Program Files\WindowsApps\Microsoft.Limitless_1.2.3.0_x64__8wekyb3d8bbwe\FlightSimulator.exe`:   true,
		`C:\XboxGames\Microsoft.limitless\Content\flightsimulator.exe`:                                      true,
		`C:\Program Files\WindowsApps\Microsoft.FlightSimulator_1.0_x64__8wekyb3d8bbwe\FlightSimulator.exe`: false,
		`D:\Steam\steamapps\common\MicrosoftFlightSimulator\FlightSimulator.exe`:                            false,
		`FlightSimulator.exe`:                 false,
		`C:\Microsoft.Limitless\launcher.exe`: false,
	} {
		if got := isMSFS2024(path); got != want {
			t.Errorf("isMSFS2024(%q) = %v, want %v", path, got, want)
		}
	}
}
