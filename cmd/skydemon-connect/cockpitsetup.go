package main

import (
	"errors"
	"io/fs"
	"log"
	"path/filepath"
	"sync"

	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

// cockpitSetupFile, in appDir, holds "off" on its first line while the
// cockpit set-up is off, which the EFB app's switch turns on and off, see
// routeserver.Setup: without the file, or with anything else in it, it
// is on, as by default.
const cockpitSetupFile = "cockpit-setup.txt"

// cockpitLoadsFile, in appDir, holds alike whether the cockpit set-up
// loads the fuel and payload.
const cockpitLoadsFile = "cockpit-loads.txt"

// cockpitNextFile, in appDir, holds alike whether the next frequency goes
// on COM1's standby.
const cockpitNextFile = "cockpit-next.txt"

// cockpitBugFile, in appDir, holds alike whether the heading bug and
// course are set at takeoff and after it, see heading-bug.js.
const cockpitBugFile = "cockpit-bug.txt"

// cockpitRefuelFile, in appDir, holds alike whether the cockpit set-up loads
// the route's fuel at a stop too, not only at the flight's start.
const cockpitRefuelFile = "cockpit-refuel.txt"

// cockpitSetup keeps whether the cockpit set-up, or what of it file is
// for, is on in file, for the route server: read as it is made, else once
// it could be, as the answers ask with each request, and written as it
// changes.
type cockpitSetup struct {
	log *log.Logger
	// file is the file's name; what says, for the log, which part it is.
	file, what string
	// dir holds the file, "" for none: the switch can't be changed then.
	dir string
	// write writes a file of dir, userfolders.WriteAppFile but in tests.
	write func(dir, name, text string) error
	// readNow and readWaiting read the file, without waiting for a file
	// another program has open and with, see On and SetOn:
	// userfolders.ReadAppFileOnce and ReadAppFile but in tests.
	readNow, readWaiting func(path string) (string, error)

	// saving keeps one write at a time, outside mu, so that On doesn't
	// wait for a write, which may retry for a while.
	saving sync.Mutex

	mu sync.Mutex
	// read: on is the file's, read once it could be, or saved; failed:
	// a read that failed was logged.
	read   bool
	on     bool
	failed bool
}

// newCockpitSetup keeps the cockpit set-up in dir's cockpitSetupFile,
// which it reads, waiting for it where another program has it open: the
// plugins aren't answered yet.
func newCockpitSetup(dir string, l *log.Logger) *cockpitSetup {
	return keptIn(dir, cockpitSetupFile, "the cockpit set-up", l,
		userfolders.ReadAppFileOnce, userfolders.ReadAppFile)
}

// newCockpitLoads keeps whether the cockpit set-up loads the fuel and
// payload in dir's cockpitLoadsFile, alike.
func newCockpitLoads(dir string, l *log.Logger) *cockpitSetup {
	return keptIn(dir, cockpitLoadsFile, "the set-up's fuel and payload", l,
		userfolders.ReadAppFileOnce, userfolders.ReadAppFile)
}

// newCockpitNext keeps whether the next frequency goes on COM1's standby in
// dir's cockpitNextFile, alike.
func newCockpitNext(dir string, l *log.Logger) *cockpitSetup {
	return keptIn(dir, cockpitNextFile, "the next frequency on standby", l,
		userfolders.ReadAppFileOnce, userfolders.ReadAppFile)
}

// newCockpitBug keeps whether the heading bug and course are set in dir's
// cockpitBugFile, alike.
func newCockpitBug(dir string, l *log.Logger) *cockpitSetup {
	return keptIn(dir, cockpitBugFile, "the heading bug and course", l,
		userfolders.ReadAppFileOnce, userfolders.ReadAppFile)
}

// newCockpitRefuel keeps whether the cockpit set-up loads the fuel at a stop
// in dir's cockpitRefuelFile, alike.
func newCockpitRefuel(dir string, l *log.Logger) *cockpitSetup {
	return keptIn(dir, cockpitRefuelFile, "refuel at stops", l,
		userfolders.ReadAppFileOnce, userfolders.ReadAppFile)
}

// keptIn keeps whether what is on in dir's file, read with readNow and
// readWaiting.
func keptIn(
	dir, file, what string, l *log.Logger, readNow, readWaiting func(path string) (string, error),
) *cockpitSetup {
	c := &cockpitSetup{
		log: l, file: file, what: what, dir: dir, write: userfolders.WriteAppFile,
		readNow: readNow, readWaiting: readWaiting,
	}
	c.on, c.read = c.readOn(c.readWaiting)

	return c
}

// On reports whether it is on: the file's, read until it could be, which
// a missing file counts as, off meanwhile, logged once. It is read once
// each time, without waiting for a file another program has open: On is
// asked with every answer to the plugins, which mustn't wait, and the
// next answer reads it again.
func (c *cockpitSetup) On() bool {
	c.mu.Lock()
	defer c.mu.Unlock()

	if !c.read {
		c.on, c.read = c.readOn(c.readNow)
	}

	return c.on
}

// errSetupNotSaved: the file couldn't be written, logged with why. The
// route server's answer says it, to the plugins of any package: it names
// the folder without the full path, which holds the Windows user name.
var errSetupNotSaved = errors.New(`couldn't save it in %LOCALAPPDATA%\SkyDemonConnect`)

// SetOn turns it on or off and saves it in the file, where that changes it,
// compared and saved as one step, one at a time: whether it changed it;
// errNoAppDir without a folder for it, else errSetupNotSaved where it
// couldn't be written, which leaves it as it was.
func (c *cockpitSetup) SetOn(turnOn bool) (bool, error) {
	if c.dir == "" {
		return false, errNoAppDir
	}

	c.saving.Lock()
	defer c.saving.Unlock()

	c.mu.Lock()
	known, isOn := c.read, c.on
	c.mu.Unlock()

	// Not read yet, as On's read doesn't wait: a file held for a moment
	// would count as off, and turning it off would leave it on. A turn is
	// the pilot's, which may wait, outside mu, so that On doesn't. One
	// that still can't be read is saved as asked. One read is kept, as
	// On's read would keep it, unless On read it meanwhile.
	if !known {
		var err error

		isOn, err = c.fileOn(c.readWaiting)
		known = err == nil

		c.mu.Lock()
		if known && !c.read {
			c.on, c.read = isOn, true
		}
		c.mu.Unlock()
	}

	if known && isOn == turnOn {
		return false, nil
	}

	err := c.write(c.dir, c.file, prose.OnOff(turnOn)+"\n")
	if err != nil {
		c.log.Printf("settings: %s not saved %s: %v", c.what, prose.OnOff(turnOn), err)

		return false, errSetupNotSaved
	}

	c.mu.Lock()
	c.read = true
	c.on = turnOn
	c.mu.Unlock()

	c.log.Printf("settings: saved %s %s", c.what, prose.OnOff(turnOn))

	return true, nil
}

// readOn is whether the file, read with read, says the set-up is on, and
// whether that is the file's: not after a read that failed, which is
// logged once. It is off then, as the pilot may have turned it off: a
// set-up that comes late does no harm, one not wanted does.
func (c *cockpitSetup) readOn(read func(string) (string, error)) (bool, bool) {
	if c.dir == "" {
		return true, true
	}

	isOn, err := c.fileOn(read)
	if err != nil {
		if !c.failed {
			c.failed = true
			c.log.Printf("settings: %s: %v; %s off until it can be read", c.file, err, c.what)
		}

		return false, false
	}

	return isOn, true
}

// fileOn is whether the file, read with read, says the set-up is on, as
// it does without the file, or why it couldn't be read.
func (c *cockpitSetup) fileOn(read func(string) (string, error)) (bool, error) {
	text, err := read(filepath.Join(c.dir, c.file))

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return true, nil
	case err != nil:
		return false, err
	}

	return userfolders.FirstLine(text) != "off", nil
}
