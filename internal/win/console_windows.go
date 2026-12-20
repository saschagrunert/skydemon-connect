//go:build windows

package win

import (
	"fmt"
	"os"
	"syscall"
)

const (
	enableQuickEditMode = 0x0040
	enableExtendedFlags = 0x0080
)

var procSetConsoleMode = kernel32.NewProc("SetConsoleMode")

// Console opens a console window for the GUI-subsystem process and
// returns it. Not the console it was started from: PowerShell does not
// wait for a GUI program, so its prompt would mix with the output.
func Console() (*os.File, error) {
	r, _, err := procAllocConsole.Call()
	if r == 0 {
		return nil, fmt.Errorf("AllocConsole: %w", err)
	}

	noQuickEdit()

	f, err := os.OpenFile("CONOUT$", os.O_RDWR, 0) //nolint:forbidigo // the console, no file
	if err != nil {
		return nil, fmt.Errorf("console: %w", err)
	}

	return f, nil
}

// noQuickEdit turns off the console's QuickEdit mode, if it can. While
// text is selected in it, Windows blocks every write to the console, and
// with it the logging and the positions.
func noQuickEdit() {
	input, err := os.OpenFile("CONIN$", os.O_RDWR, 0) //nolint:forbidigo // the console, no file
	if err != nil {
		return
	}

	defer func() { _ = input.Close() }()

	h := syscall.Handle(input.Fd())

	var mode uint32

	if syscall.GetConsoleMode(h, &mode) != nil {
		return
	}

	mode = mode&^enableQuickEditMode | enableExtendedFlags
	_, _, _ = procSetConsoleMode.Call(uintptr(h), uintptr(mode))
}
