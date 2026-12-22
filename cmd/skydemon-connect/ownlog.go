package main

import (
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/logfile"
)

// logUsage writes text, the usage error of a start, by MSFS with auto, as
// logfile.Other in the first of dirs it can: the box reportUsage shows may
// be closed unread, or go as an update ends the new version that shows it.
// Also while another copy runs, whose log it leaves alone, as it does the
// logs before.
func logUsage(text string, auto bool, dirs ...string) {
	// Its first line: the rest is what to do.
	text, _, _ = strings.Cut(text, "\n")

	option := "an option"
	if auto {
		option += " in exe.xml"
	}

	logfile.Writef(dirs, "SkyDemonConnect %s not started, %s is wrong: %s", version, option,
		text)
}

// logNotStarted writes why a start by MSFS didn't start, text, as
// logfile.Other in the first of dirs it can, as logUsage, and reports
// whether it could.
func logNotStarted(text string, dirs ...string) bool {
	return logfile.Writef(dirs, "SkyDemonConnect %s not started: %s", version, text)
}
