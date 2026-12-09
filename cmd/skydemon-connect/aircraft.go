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
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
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
	// saved takes the path of each profile saved, for the tray; nil for
	// none to tell.
	saved *savedFile
}

// errNotSaved: the profile couldn't be saved, as the error after it says.
var errNotSaved = errors.New("couldn't save the aircraft")

// newAircraftMaker makes profiles for SkyDemon's routes in routes, whose
// Aircraft folder is beside it, and tells saved of each.
func newAircraftMaker(routes string, saved *savedFile, l *log.Logger) *aircraftMaker {
	return &aircraftMaker{
		log:      l,
		appDir:   appDir(),
		skydemon: flightplan.AircraftFolder(routes),
		latest:   simbrief.New(userAgent()).LatestAirframe,
		docs:     documentsDir,
		saved:    saved,
	}
}

// Texts of the balloon of an aircraft profile saved.
const (
	aircraftSavedTitle = "SkyDemon aircraft created"
	aircraftSavedText  = ". Click to show it in Explorer, then copy it into SkyDemon's " +
		"Aircraft folder."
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
// noticeHub, whose click shows the file in Explorer: for the tray only,
// as the EFB app, which made the profile, says so already, so it isn't
// told while MSFS runs.
func (f *savedFile) notice() *notice {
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

	return &notice{
		title: aircraftSavedTitle,
		text: "Saved " + balloonCut(*path, tray.MaxBalloon-1-len("Saved ")-
			len(aircraftSavedText)) + aircraftSavedText,
		show: func() error {
			err := show(*path)
			if err != nil {
				return fmt.Errorf("couldn't show %s in Explorer: %w", *path, err)
			}

			return nil
		},
		file: *path, trayOnly: true,
	}
}

// aircraftFolder is where Create SkyDemon aircraft saves the profiles
// below the Documents folder: SkyDemonConnect\Aircraft, of
// SkyDemonConnect's own, never SkyDemon's Aircraft folder, whose profiles
// the pilot made.
func aircraftFolder() string { return filepath.Join("SkyDemonConnect", "Aircraft") }

// documentsName stands for the Documents folder in what the EFB app is
// told, see inDocuments.
const documentsName = "Documents"

// inDocuments is path, a folder below docs, the Documents folder, as
// relative to it after documentsName, e.g.
// Documents\SkyDemonConnect\Aircraft, "" for one that isn't below it: the
// EFB app shows it, and any program on this PC that asks as it does
// reads it, without the user's name a full path holds.
func inDocuments(docs, path string) string {
	if docs == "" {
		return ""
	}

	rel, err := filepath.Rel(docs, path)
	if err != nil || !filepath.IsLocal(rel) {
		return ""
	}

	return filepath.Join(documentsName, rel)
}

// withoutDocuments is text, an error's, with docs, the Documents
// folder, also in Windows' \\?\ form of a long path, as documentsName,
// see inDocuments.
func withoutDocuments(text, docs string) string {
	return withoutFolder(text, docs, documentsName)
}

// make makes and saves the profile of the sim's aircraft s: see
// routeserver.AircraftMaker. The folders in the result, and the error,
// are relative to the Documents folder, see inDocuments; the log has
// them in full.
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

		return nil, fmt.Errorf("%w: %s%s", errNotSaved, withoutDocuments(win.FullStop(err), docs),
			blockedText(err, folder, m.docs))
	}

	from := "without SimBrief's equipment: " + why
	if equipment != nil {
		from = "with SimBrief's equipment"
	}

	m.log.Printf("aircraft: %q (%s) saved as %s, %s", p.Name, p.Registration,
		filepath.Join(folder, name), from)
	m.saved.set(filepath.Join(folder, name))

	r := p.Report(why)
	r.File, r.Folder, r.SkyDemonFolder = name, inDocuments(docs, folder),
		inDocuments(docs, m.skydemon)

	return r, nil
}

// userFileError is err of simbriefUser, for the EFB app: the file named
// by its name only, not its path, which holds the Windows user name, as
// the answer goes to the plugins of any package; the log has it whole.
func userFileError(err error) string {
	var pathErr *fs.PathError

	switch {
	case errors.As(err, &pathErr):
		return simbriefUserFile + ": " + pathErr.Err.Error()
	case errors.Is(err, fileio.ErrTooBig):
		return simbriefUserFile + ": " + fileio.ErrTooBig.Error()
	}

	// ParseUser's, by the file's name, or errNoAppDir.
	return err.Error()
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
		return nil, "no SimBrief user set up (Settings… in the tray menu)"
	case err != nil:
		m.log.Printf("aircraft: SimBrief user: %v", err)

		return nil, "couldn't read your SimBrief user: " + userFileError(err)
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
