// Package main is SkyDemonConnect: it feeds the Microsoft Flight Simulator
// 2024 aircraft position to SkyDemon (and other EFB apps) at 30 Hz, via
// ForeFlight-style UDP and/or NMEA on a COM port.
package main

import (
	"errors"
	"flag"
	"os"
)

// version is set at build time with -ldflags "-X main.version=...".
var version = "dev"

const (
	exitError = 1
	exitUsage = 2
)

func main() {
	prepared := prepare()

	c, usage, err := parseFlags(os.Args[1:])

	switch {
	case errors.Is(err, flag.ErrHelp):
		notify(usage, false)
		os.Exit(0)
	case err != nil:
		reportUsage(usage, c.auto || autoGiven(os.Args[1:]))
		os.Exit(exitUsage)
	case c.version:
		notify("SkyDemonConnect "+version, false)
		os.Exit(0)
	}

	// Logged once the log is open, as what the settings did.
	c.prepared = prepared

	c, err = configured(&c, appDir())
	if err != nil {
		reportUsage(usageText(err), c.auto)
		os.Exit(exitUsage)
	}

	os.Exit(run(&c))
}

// configured is c with the settings in dir, see configure, checked for
// the options that need others, e.g. -baud's -com, once the settings may
// have given those, see checkCombined.
func configured(c *config, dir string) (config, error) {
	out := configure(c, dir)
	err := checkCombined(&out)

	return out, err
}
