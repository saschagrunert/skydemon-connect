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

// cockpitSetup keeps whether the cockpit set-up is on in cockpitSetupFile,
// for the route server: read once it could be, as the answers ask with
// each request, and written as it changes.
type cockpitSetup struct {
	log *log.Logger
	// dir holds the file, "" for none: the switch can't be changed then.
	dir string
	// write writes a file of dir, userfolders.WriteAppFile but in tests.
	write func(dir, name, text string) error
	// readNow and readWaiting read the file, without waiting for a file
	// another program has open and with, see readOn and SetOn:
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

// newCockpitSetup keeps the cockpit set-up in dir's cockpitSetupFile.
func newCockpitSetup(dir string, l *log.Logger) *cockpitSetup {
	return &cockpitSetup{
		log: l, dir: dir, write: userfolders.WriteAppFile,
		readNow: userfolders.ReadAppFileOnce, readWaiting: userfolders.ReadAppFile,
	}
}

// On reports whether the cockpit set-up is on: the file's, read until it
// could be, which a missing file counts as, on meanwhile, logged once.
func (c *cockpitSetup) On() bool {
	c.mu.Lock()
	defer c.mu.Unlock()

	if !c.read {
		c.on, c.read = c.readOn()
	}

	return c.on
}

// errSetupNotSaved: the file couldn't be written, logged with why. The
// route server's answer says it, to the plugins of any package: it names
// the folder without the full path, which holds the Windows user name.
var errSetupNotSaved = errors.New(`couldn't save it in %LOCALAPPDATA%\SkyDemonConnect`)

// SetOn turns the cockpit set-up on or off and saves it in the file,
// where that changes it, compared and saved as one step, one at a time:
// whether it changed it; errNoAppDir without a folder for it, else
// errSetupNotSaved where it couldn't be written, which leaves it as it
// was.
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
	// would count as on, and turning it on would leave it off. A turn is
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

	err := c.write(c.dir, cockpitSetupFile, prose.OnOff(turnOn)+"\n")
	if err != nil {
		c.log.Printf("settings: the cockpit set-up not saved %s: %v", prose.OnOff(turnOn), err)

		return false, errSetupNotSaved
	}

	c.mu.Lock()
	c.read = true
	c.on = turnOn
	c.mu.Unlock()

	c.log.Printf("settings: saved the cockpit set-up %s", prose.OnOff(turnOn))

	return true, nil
}

// readOn is whether the file says the set-up is on, and whether that is
// the file's: not after a read that failed, which is logged once, and
// tried again with the next call. It is read once, without waiting for a
// file another program has open: On is asked with every answer to the
// plugins, which mustn't wait, and the next answer reads it again.
func (c *cockpitSetup) readOn() (bool, bool) {
	if c.dir == "" {
		return true, true
	}

	isOn, err := c.fileOn(c.readNow)
	if err != nil {
		if !c.failed {
			c.failed = true
			c.log.Printf("settings: %s: %v; the cockpit set-up is on until it can be read",
				cockpitSetupFile, err)
		}

		return true, false
	}

	return isOn, true
}

// fileOn is whether the file, read with read, says the set-up is on, as
// it does without the file, or why it couldn't be read.
func (c *cockpitSetup) fileOn(read func(string) (string, error)) (bool, error) {
	text, err := read(filepath.Join(c.dir, cockpitSetupFile))

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return true, nil
	case err != nil:
		return true, err
	}

	return userfolders.FirstLine(text) != "off", nil
}
