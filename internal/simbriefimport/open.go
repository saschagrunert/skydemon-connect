package simbriefimport

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// Texts of Open in SkyDemon, which a plan saved offers, see saved: the EFB
// app as a button, the tray in its box or with a click on its balloon.
const (
	// openAskText follows the tray's box.
	openAskText = "\n\nOpen it in SkyDemon now?"
	// openHint ends savedText, and clickHint takes its place in a balloon
	// whose click opens the plan.
	openHint  = ": open it in SkyDemon."
	clickHint = ": click here to open it in SkyDemon."
	// openedText is for the EFB app: Windows may not let a program the app
	// starts come before the one the pilot clicks in.
	openedText    = "Handed to SkyDemon on the PC: its window may be behind MSFS."
	notOpenedText = "Couldn't open " + simbrief.FileName + ": open it in SkyDemon yourself, " +
		"from its Routes folder."
	inFlightText = "Not opened in flight, as SkyDemon would take the focus from MSFS."
)

var (
	errNoProgram    = errors.New("no program to open it")
	errOtherProgram = errors.New("isn't SkyDemon")
)

// skyDemon is the exe Windows opens SkyDemon's routes with, or why it
// can't open them in SkyDemon, e.g. as none is registered, for which
// Windows would ask, or another program is.
func (s *Import) skyDemon() (string, error) {
	if s.program == nil || s.openFile == nil {
		return "", errNoProgram
	}

	exe, err := s.program()
	if err != nil {
		return "", err
	}

	if !strings.Contains(strings.ToLower(exe), "skydemon") {
		return "", fmt.Errorf("%s %w", exe, errOtherProgram)
	}

	return exe, nil
}

// canOpen reports whether Open can open the plan just saved, which the
// log says for each.
func (s *Import) canOpen() bool {
	exe, err := s.skyDemon()
	if err != nil {
		s.log.Printf("simbrief: Open in SkyDemon isn't offered: Windows' program for "+
			".flightplan files: %v", err)

		return false
	}

	s.log.Printf("simbrief: Open in SkyDemon is offered: %s", exe)

	return true
}

// airborne reports whether the sim's aircraft flies, when SkyDemon isn't
// opened, as it takes the focus from MSFS: not while MSFS loads a flight,
// at a position in the air, see position.Flight.Placed.
func (s *Import) airborne() bool {
	if s.flight == nil {
		return false
	}

	f, ok := s.flight()

	return ok && f.Placed && !f.Sample.OnGround
}

// Open opens simbrief.FileName of SkyDemon's Routes folder, the plan
// imported last, in SkyDemon, and nothing else, on the pilot's click, e.g.
// as a balloon's Show: the error is what to tell. It may block while
// SkyDemon starts.
func (s *Import) Open() error {
	if s.airborne() {
		s.log.Printf("simbrief: %s not opened: in flight", simbrief.FileName)

		return importError(inFlightText)
	}

	exe, err := s.skyDemon()
	if err == nil {
		err = s.openPlan()
	}

	if err != nil {
		s.log.Printf("simbrief: %s not opened: %v", simbrief.FileName, err)

		return importError(notOpenedText)
	}

	s.log.Printf("simbrief: %s handed to %s", simbrief.FileName, exe)

	return nil
}

// openPlan is Open's opening: not of a file that isn't there, for which
// Explorer would open another folder, see win.Open.
func (s *Import) openPlan() error {
	dir, err := s.routes()
	if err != nil {
		return err
	}

	file := filepath.Join(dir, simbrief.FileName)

	_, err = os.Stat(file)
	if err != nil {
		return err
	}

	return s.openFile(file)
}

// OpenEFB is Open for the EFB app's Open in SkyDemon, see
// routeserver.Config.OpenPlan.
func (s *Import) OpenEFB(context.Context) (routeserver.Imported, error) {
	err := s.Open()
	if err != nil {
		return routeserver.Imported{}, err
	}

	return routeserver.Imported{Text: openedText}, nil
}

// answerOpen opens the plan as the tray's box, see openAskText, was
// answered, in the background, and tells report why it couldn't.
func (s *Import) answerOpen(yes bool, report func(text string, isErr bool)) {
	if !yes {
		return
	}

	s.work.Run(func() (string, bool) {
		err := s.Open()
		if err != nil {
			return err.Error(), true
		}

		return "", false
	}, report)
}
