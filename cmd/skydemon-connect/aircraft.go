package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"path/filepath"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/aircraft"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/win"
)

// aircraftMaker makes SkyDemon aircraft profiles of the sim's aircraft
// for the EFB app's Create SkyDemon aircraft, into SkyDemonConnect's own
// folder, with SimBrief's equipment of it where the pilot's latest
// SimBrief plan is for it.
type aircraftMaker struct {
	log *log.Logger
	// appDir holds simbriefUserFile; "" for none.
	appDir string
	// skydemon is SkyDemon's Aircraft folder, which the pilot copies
	// them into, "" when not known.
	skydemon string
	// latest fetches the user's latest airframe: simbrief.Client's, or a
	// test's.
	latest func(context.Context, simbrief.User) (*simbrief.Airframe, error)
	// docs is the Documents folder, which the profiles go below, see
	// aircraftFolder: documentsDir, or a test's.
	docs func() (string, error)
}

// errNotSaved: the profile couldn't be saved, as the error after it says.
var errNotSaved = errors.New("couldn't save the aircraft")

// newAircraftMaker makes profiles for SkyDemon's routes in routes, whose
// Aircraft folder is beside it.
func newAircraftMaker(routes string, l *log.Logger) *aircraftMaker {
	return &aircraftMaker{
		log:      l,
		appDir:   appDir(),
		skydemon: flightplan.AircraftFolder(routes),
		latest:   simbrief.New(userAgent()).LatestAirframe,
		docs:     documentsDir,
	}
}

// aircraftFolder is where Create SkyDemon aircraft saves the profiles
// below the Documents folder: SkyDemonConnect\Aircraft, of
// SkyDemonConnect's own, never SkyDemon's Aircraft folder, whose profiles
// the pilot made.
func aircraftFolder() string { return filepath.Join("SkyDemonConnect", "Aircraft") }

// make makes and saves the profile of the sim's aircraft s: see
// routeserver.AircraftMaker.
func (m *aircraftMaker) make(ctx context.Context, s *aircraft.Sim) (*aircraft.Result, error) {
	equipment, why := m.equipment(ctx, s)

	// Canceled: the app is quitting or the EFB app went away, no one
	// would hear of the file. A deadline still saves, without SimBrief.
	if errors.Is(ctx.Err(), context.Canceled) {
		return nil, fmt.Errorf("%w: %w", errNotSaved, ctx.Err())
	}

	p := aircraft.New(s, equipment)

	docs, err := m.docs()
	folder := filepath.Join(docs, aircraftFolder())

	name := ""
	if err == nil {
		name, err = aircraft.Save(docs, aircraftFolder(), p.FileBase(), p.XML())
	}

	if err != nil {
		m.log.Printf("aircraft: %v", err)

		return nil, fmt.Errorf("%w: %s%s", errNotSaved, win.FullStop(err),
			blockedText(err, folder, m.docs))
	}

	from := "without SimBrief's equipment: " + why
	if equipment != nil {
		from = "with SimBrief's equipment"
	}

	m.log.Printf("aircraft: %q (%s) saved as %s, %s", p.Name, p.Registration,
		filepath.Join(folder, name), from)

	r := p.Report(why)
	r.File, r.Folder, r.SkyDemonFolder = name, folder, m.skydemon

	return r, nil
}

// equipment is SimBrief's equipment of the sim's aircraft s, of the
// airframe of the pilot's latest SimBrief plan, and "", or nil and why
// not: no SimBrief user set up, SimBrief's answer, or another aircraft.
// SimBrief is asked only with a user set up, and the log never names it.
func (m *aircraftMaker) equipment(
	ctx context.Context,
	s *aircraft.Sim,
) (*aircraft.Equipment, string) {
	u, _, err := simbriefUser(m.appDir)

	switch {
	case errors.Is(err, errNoUserFile):
		return nil, "no SimBrief user set up (Settings → SimBrief user… in the tray menu)"
	case err != nil:
		m.log.Printf("aircraft: SimBrief user: %v", err)

		return nil, "couldn't read your SimBrief user: " + err.Error()
	}

	m.log.Printf("aircraft: fetching the aircraft of the latest SimBrief plan of %v", u)

	a, err := m.latest(ctx, u)
	if err != nil {
		m.log.Printf("aircraft: SimBrief: %v", err)

		// Without its full stop: the EFB app puts one after it.
		return nil, strings.TrimSuffix(fetchFailedText(err), ".")
	}

	eq, why := aircraft.FromSimBrief(s, a)
	if eq == nil {
		m.log.Printf("aircraft: SimBrief: %s", why)
	}

	return eq, why
}
