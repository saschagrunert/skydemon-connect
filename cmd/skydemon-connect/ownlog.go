package main

import (
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/logfile"
)

// logUsage writes text, the usage error of a start by MSFS, to this
// process's own log in the first of dirs it can, and reports whether it
// could: a box would wait unseen at MSFS's start.
func logUsage(text string, dirs ...string) bool {
	// Its first line: the rest is how to see the options.
	text, _, _ = strings.Cut(text, "\n")

	return logfile.Ownf(dirs, "SkyDemonConnect %s not started, an option in exe.xml is wrong: %s",
		version, text)
}

// logNotStarted writes why a start by MSFS didn't start, text, to this
// process's own log in the first of dirs it can, and reports whether it
// could, as logUsage.
func logNotStarted(text string, dirs ...string) bool {
	return logfile.Ownf(dirs, "SkyDemonConnect %s not started: %s", version, text)
}
