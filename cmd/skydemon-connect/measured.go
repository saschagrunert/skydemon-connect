package main

import (
	"errors"
	"fmt"
	"io/fs"
	"log"
	"path/filepath"
	"sync"

	"github.com/saschagrunert/skydemon-connect/internal/aircraft"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

// measuredFile holds the cruise measured in flights, see measuredCruise, in
// the app's folder.
const measuredFile = "measured.json"

// errMeasuredNotKept: the file couldn't be read or written, logged with why.
// The route server's answer says it, to the plugins of any package: it
// names the folder without the full path, which holds the Windows user name.
var errMeasuredNotKept = errors.New(
	`couldn't keep the cruise measured in %LOCALAPPDATA%\SkyDemonConnect`)

// measuredCruise keeps the cruise the EFB app measured in flights, by the
// aircraft's title in the sim, in dir's measuredFile, for Create SkyDemon
// aircraft. The file is read and written as it is needed, after a flight
// and as an aircraft is made.
type measuredCruise struct {
	log *log.Logger
	// dir is the app's folder, "" for none.
	dir string
	// mu is held from the read to the write.
	mu sync.Mutex
}

// keep keeps newest with what was measured before, see aircraft.KeepMeasured,
// and logs it: see routeserver.MeasuredKeeper. A file that is there but
// can't be read just now, e.g. as another program holds it, isn't written:
// the EFB app asks again. One that is no list of the app's is written anew.
func (c *measuredCruise) keep(newest *aircraft.Measured) error {
	if c.dir == "" {
		return errNoAppDir
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	kept, err := c.read()
	if err != nil {
		c.log.Printf("aircraft: the cruise measured of %q isn't kept: %v", newest.Title, err)

		return errMeasuredNotKept
	}

	text, err := aircraft.MarshalKept(aircraft.KeepMeasured(kept, newest))
	if err == nil {
		err = userfolders.WriteAppFile(c.dir, measuredFile, text)
	}

	if err != nil {
		c.log.Printf("aircraft: the cruise measured of %q isn't kept: %v", newest.Title, err)

		return errMeasuredNotKept
	}

	c.log.Printf("aircraft: measured the cruise of %q: %s", newest.Title, newest.Text())

	return nil
}

// levels is the cruise measured of the aircraft title, nil for none, or
// where the file can't be read, which is logged.
func (c *measuredCruise) levels(title string) []aircraft.Level {
	if c.dir == "" {
		return nil
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	kept, err := c.read()
	if err != nil {
		c.log.Printf("aircraft: without the cruise measured: %v", err)

		return nil
	}

	for _, m := range kept {
		if m.Title == title {
			return m.Levels
		}
	}

	return nil
}

// read is what the file holds, nothing without it, or for one that is none
// of the app's or too big, which is logged: the error is that of a file
// there which can't be read now.
func (c *measuredCruise) read() ([]aircraft.Measured, error) {
	text, err := userfolders.ReadAppFileAtMost(
		filepath.Join(c.dir, measuredFile), aircraft.MaxMeasured)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return nil, nil
	case errors.Is(err, fileio.ErrTooBig):
	case err != nil:
		return nil, fmt.Errorf("%s: %w", measuredFile, err)
	default:
		var kept []aircraft.Measured

		kept, err = aircraft.ParseKept(text)
		if err == nil {
			return kept, nil
		}
	}

	c.log.Printf("aircraft: %s is none of SkyDemonConnect's, so it is noted anew: %v",
		measuredFile, err)

	return nil, nil
}
