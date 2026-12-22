package main

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"path/filepath"
	"strings"
	"sync/atomic"

	"github.com/saschagrunert/skydemon-connect/internal/aircraft"
	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/notice"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver/pace"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/simbriefimport"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

// aircraftMaker makes SkyDemon aircraft profiles of the sim's aircraft
// for the EFB app's Create SkyDemon aircraft, into SkyDemonConnect's own
// folder, with SimBrief's equipment of it where the pilot's latest
// SimBrief plan is for it.
type aircraftMaker struct {
	log *log.Logger
	// appDir holds simbriefimport.UserFile; "" for none.
	appDir string
	// skydemon is SkyDemon's Aircraft folder, which the pilot copies
	// them into, "" when not known.
	skydemon string
	// latest fetches the user's latest airframe: simbrief.Client's, or a
	// test's.
	latest func(context.Context, simbrief.User) (*simbrief.Airframe, error)
	// asked limits latest to simbriefPerHour.
	asked pace.Limiter
	// docs is the Documents folder, which the profiles go below, see
	// aircraftFolder: documentsDir, or a test's.
	docs func() (string, error)
	// measured is the cruise measured in flights of the sim's aircraft of
	// a title: measuredCruise's levels, nil for none.
	measured func(title string) []aircraft.Level
	// saved takes the path of each profile saved, for the tray; nil for
	// none to tell.
	saved *savedFile
}

// errNotSaved: the profile couldn't be saved, as the error after it says.
var errNotSaved = errors.New("couldn't save the aircraft")

// simbriefPerHour is how often SimBrief is asked for the equipment in an
// hour at most, as for the EFB app's imports: any MSFS package can have
// aircraft made, more often, and SimBrief bans apps that poll it.
const simbriefPerHour = 6

// errAskedOften: SimBrief was asked simbriefPerHour times in the last
// hour.
var errAskedOften = errors.New("SimBrief was asked often in the last hour")

// newAircraftMaker makes profiles for SkyDemon's routes in routes, whose
// Aircraft folder is beside it, with the cruise measured, and tells saved of
// each.
func newAircraftMaker(
	routes string,
	measured func(title string) []aircraft.Level,
	saved *savedFile,
	l *log.Logger,
) *aircraftMaker {
	return &aircraftMaker{
		log:      l,
		appDir:   appDir(),
		skydemon: flightplan.AircraftFolder(routes),
		latest:   simbrief.New(userAgent(), simbriefApp()).LatestAirframe,
		docs:     documentsDir,
		measured: measured,
		saved:    saved,
	}
}

// Texts of the balloon of an aircraft profile saved.
const (
	aircraftSavedTitle = "SkyDemon aircraft created"
	aircraftSavedText  = ". Click to show it in Explorer; close SkyDemon, then copy it into " +
		"its Aircraft folder."
)

// savedFile is the file Create SkyDemon aircraft saved last, until the
// tray took it to tell, see notice.
type savedFile struct {
	path atomic.Pointer[string]
	// show shows a file: showFile, or a test's.
	show func(path string) error
}

// set notes path to tell, in place of one not told yet.
func (f *savedFile) set(path string) {
	if f != nil {
		f.path.Store(&path)
	}
}

// notice is the notice of the file saved, nil for none, once, see
// notice.Hub, whose click shows the file in Explorer: for the tray only,
// as the EFB app, which made the profile, says so already, so it isn't
// told while MSFS runs.
func (f *savedFile) notice() *notice.Notice {
	if f == nil {
		return nil
	}

	path := f.path.Swap(nil)
	if path == nil {
		return nil
	}

	show := f.show
	if show == nil {
		show = showFile
	}

	return &notice.Notice{
		Title: aircraftSavedTitle,
		Text: "Saved " + prose.CutEllipsis(*path, balloon.MaxText-1-len("Saved ")-
			len(aircraftSavedText)) + aircraftSavedText,
		Show: notice.ShowingFile(show, *path), File: *path, TrayOnly: true,
	}
}

// aircraftFolder is where Create SkyDemon aircraft saves the profiles
// below the Documents folder: SkyDemonConnect\Aircraft, of
// SkyDemonConnect's own, never SkyDemon's Aircraft folder, whose profiles
// the pilot made.
func aircraftFolder() string { return filepath.Join(appName, "Aircraft") }

// make makes and saves the profile of the sim's aircraft s: see
// routeserver.AircraftMaker. The folders in the result, and the error,
// are relative to the Documents folder, see userfolders.InDocuments;
// the log has them in full.
func (m *aircraftMaker) make(ctx context.Context, s *aircraft.Sim) (*aircraft.Result, error) {
	equipment, why := m.equipment(ctx, s)

	// Canceled: the app is quitting or the EFB app went away, no one
	// would hear of the file. A deadline still saves, without SimBrief.
	if errors.Is(ctx.Err(), context.Canceled) {
		return nil, fmt.Errorf("%w: %w", errNotSaved, ctx.Err())
	}

	p := aircraft.New(s, equipment)
	p.SetMeasured(m.measured(s.Title))

	docs, err := m.docs()
	folder := filepath.Join(docs, aircraftFolder())

	name := ""
	if err == nil {
		name, err = aircraft.Save(docs, aircraftFolder(), p.FileBase(), p.XML())
	}

	if err != nil {
		m.log.Printf("aircraft: %v", err)

		text := userfolders.WithoutDocuments(prose.FullStop(err), docs) +
			userfolders.BlockedText(err, folder, m.docs)

		return nil, fmt.Errorf("%w: %s", errNotSaved, text)
	}

	from := "without SimBrief's equipment: " + why
	if equipment != nil {
		from = "with SimBrief's equipment"
	}

	m.log.Printf("aircraft: %q (%s) saved as %s, %s", p.Name, p.Registration,
		filepath.Join(folder, name), from)
	m.saved.set(filepath.Join(folder, name))

	r := p.Report(why)
	r.File, r.Folder, r.SkyDemonFolder = name, userfolders.InDocuments(docs, folder),
		userfolders.InDocuments(docs, m.skydemon)

	return r, nil
}

// userFileError is err of simbriefimport.User, for the EFB app: the file named
// by its name only, not its path, which holds the Windows user name, as
// the answer goes to the plugins of any package; the log has it whole.
func userFileError(err error) string {
	if pathErr, ok := errors.AsType[*fs.PathError](err); ok {
		return simbriefimport.UserFile + ": " + pathErr.Err.Error()
	}

	if errors.Is(err, fileio.ErrTooBig) {
		return simbriefimport.UserFile + ": " + fileio.ErrTooBig.Error()
	}

	// ParseUser's, by the file's name, or errNoAppDir.
	return err.Error()
}

// equipment is SimBrief's equipment of the sim's aircraft s, of the
// airframe of the pilot's latest SimBrief plan, and "", or nil and why
// not: no SimBrief user set up, asked simbriefPerHour times in the last
// hour, SimBrief's answer, or another aircraft.
// SimBrief is asked only with a user set up, and the log never names it.
func (m *aircraftMaker) equipment(
	ctx context.Context,
	s *aircraft.Sim,
) (*aircraft.Equipment, string) {
	u, _, err := simbriefimport.User(m.appDir)

	switch {
	case errors.Is(err, simbriefimport.ErrNoUserFile):
		return nil, "no SimBrief user set up (Settings… in the tray menu)"
	case err != nil:
		m.log.Printf("aircraft: SimBrief user: %v", err)

		return nil, "couldn't read your SimBrief user: " + userFileError(err)
	}

	_, err = m.asked.Start(0, simbriefPerHour, errAskedOften)
	if err != nil {
		return nil, fmt.Sprintf("it is asked no more than %d times an hour for aircraft, so "+
			"create this one again after %s for its equipment", simbriefPerHour,
			m.asked.Again().Format("15:04Z"))
	}

	m.log.Printf("aircraft: fetching the aircraft of the latest SimBrief plan of %v", u)

	a, err := m.latest(ctx, u)
	if err != nil {
		m.log.Printf("aircraft: SimBrief: %v", err)

		// Without its full stop: the EFB app puts one after it.
		return nil, strings.TrimSuffix(simbriefimport.FetchFailedText(err), ".")
	}

	eq, why := aircraft.FromSimBrief(s, a)
	if eq == nil {
		m.log.Printf("aircraft: SimBrief: %s", why)
	}

	return eq, why
}
