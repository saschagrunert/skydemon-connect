package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
)

const (
	// simbriefUserFile holds the pilot's SimBrief username or pilot ID, on
	// its first line, in appDir. There is no flag for it, as for the
	// openAIP key: flags end up in exe.xml and in the log.
	simbriefUserFile = "simbrief-user.txt"
	// simbriefRecordFile, in appDir, records the routes the import wrote,
	// to tell them from the pilot's while unchanged, see
	// simbrief.NewestRoute, and their alternates.
	simbriefRecordFile = "simbrief-written.json"
	// importWait bounds an import, SimBrief's answer and the file
	// written, the EFB app's as the route server does.
	importWait = routeserver.ImportWait
)

// userErrText is what an import, or Check SimBrief now, tells of err,
// simbriefUser's error.
func userErrText(err error) string {
	switch {
	case errors.Is(err, errNoUserFile):
		return "No SimBrief user set up: type it in Settings… in the tray menu."
	case errors.Is(err, errNoAppDir):
		return "No SimBrief user can be set up: Windows gives SkyDemonConnect no folder " +
			"for its settings (%LOCALAPPDATA%)."
	}

	return "Couldn't read your SimBrief user: " + prose.FullStop(err)
}

// errNoUserFile: simbriefUserFile isn't there, or is empty.
var errNoUserFile = errors.New("no SimBrief user set up")

// simbriefUser is the user of the first line of simbriefUserFile in dir
// that isn't blank, and the file's path, which is there also with an
// error: errNoAppDir without dir.
func simbriefUser(dir string) (simbrief.User, string, error) {
	if dir == "" {
		return simbrief.User{}, `%LOCALAPPDATA%\SkyDemonConnect\` + simbriefUserFile, errNoAppDir
	}

	path := filepath.Join(dir, simbriefUserFile)

	text, err := readAppFile(path)

	switch {
	case errors.Is(err, os.ErrNotExist):
		return simbrief.User{}, path, errNoUserFile
	case err != nil:
		return simbrief.User{}, path, err
	}

	line := firstLine(text)
	if line == "" {
		return simbrief.User{}, path, errNoUserFile
	}

	u, err := simbrief.ParseUser(line)
	if err != nil {
		return simbrief.User{}, path, fmt.Errorf("%s: %w", filepath.Base(path), err)
	}

	return u, path, nil
}

// simbriefWithheld is the route server's Config.Withheld of the import's
// record in dir, nil without dir: the alternates of the routes the import
// wrote, their start and end where they were, which the route server
// never hands out by itself.
func simbriefWithheld(dir string) func(path string, routes []flightplan.Route) []int {
	if dir == "" {
		return nil
	}

	record := recordFile(dir)

	return func(path string, routes []flightplan.Route) []int {
		return simbrief.Withheld(record, path, routes)
	}
}

// simbriefNamed is the route server's Config.Named of the import's record
// in dir, nil without dir: the name of the routes of the import's file,
// e.g. "SimBrief EDDK-EDLN", of its plan's airports.
func simbriefNamed(dir string) func(path string) string {
	if dir == "" {
		return nil
	}

	record := recordFile(dir)

	return func(path string) string { return simbrief.RouteName(record, path) }
}

// recordFile is the import's record in dir, "" without dir: none.
func recordFile(dir string) string {
	if dir == "" {
		return ""
	}

	return filepath.Join(dir, simbriefRecordFile)
}

// simbriefImport imports the pilot's latest SimBrief plan into SkyDemon's
// routes, for the tray, in the background, and for the EFB app, through
// the route server: one at a time of either.
type simbriefImport struct {
	log *log.Logger
	// appDir holds simbriefUserFile and simbriefRecordFile; "" for none.
	appDir string
	// routes is the folder of SkyDemon's routes, see routesFolder.
	routes func() (string, error)
	// latest fetches the user's latest plan: simbrief.Client's, or a
	// test's.
	latest func(context.Context, simbrief.User) (*simbrief.Plan, error)
	// saveFile writes a plan into SkyDemon's routes folder: simbrief.Save,
	// or a test's.
	saveFile func(dir string, p *simbrief.Plan, a *flightplan.Aircraft, record string,
		l *log.Logger) error
	// docs is the Documents folder, for blockedText and efbText:
	// documentsDir, or a test's; home the user's profile, for efbText:
	// os.UserHomeDir, or a test's.
	docs func() (string, error)
	home func() (string, error)
	// served: SkyDemon routes are on, which hand the plan saved, the
	// newest route, to the avionics and the EFB app.
	served bool
	// flight is the sim's aircraft in its flight, as the route server has
	// it, nil for none; clock is the time: time.Now, or a test's. By
	// them the import warns of a plan that may not be the one flown, see
	// check.
	flight func() (position.Flight, bool)
	clock  func() time.Time
	// since is when the import was made, as the app started, from which
	// the plans imported by themselves are counted, see autoDone.
	since time.Time
	// notices tells of a plan imported by itself, see autoDone, of one
	// that waits for the end of the flight, and of the pilot's changes
	// kept, see tellKept; and replies to the tray's imports.
	notices *noticeHub
	// show shows a file in Explorer: showFile, or a test's; nil for
	// showFile.
	show func(path string) error
	// seen keeps the plan seen last, see lastSeen.
	seen seenPlans
	// work runs the import, the tray's in the background, the EFB app's
	// in its request's.
	work background

	mu sync.Mutex
	// cancel ends the import running, the tray's, the EFB app's or a
	// look of the watch's, nil without; looking is closed once a look
	// of the watch's running ends, nil without, see take.
	cancel  context.CancelFunc
	looking chan struct{}
	// closed: the app is stopping, nothing more is imported.
	closed bool
	// auto is the plan last imported by itself, nil for none, at autoAt,
	// see imported, and autoCount counts those.
	auto      *route.Imported
	autoAt    time.Time
	autoCount int64
	// waiting is the plan that waits for the flight, nil for none, see
	// importNew; noRoutes the one last not imported without the Routes
	// folder, logged once; aheadLogged the one last logged as made ahead
	// of the PC's clock, see madeAt.
	waiting     *waitingPlan
	noRoutes    *seenPlan
	aheadLogged string
	// connectedAt is when the sim connected, zero while it isn't, see
	// flightState.
	connectedAt time.Time
	// waitTold is the plan last told to wait for the end of the flight,
	// see importNew.
	waitTold seenPlan
	// failed is the plan last not imported by itself as it couldn't be
	// saved, the zero seenPlan for none, logged and told once, see
	// autoSave; refusedTold is the SimBrief user and SimBrief's refusal
	// last told, see tellRefused.
	failed      seenPlan
	refusedTold string
}

// newSimBriefImport imports into c's routes folder, with the user's file
// in appDir, the sim's aircraft where flight, nil for none, says, and
// tells notices, nil for none, of a plan imported by itself.
func newSimBriefImport(
	c *config,
	flight func() (position.Flight, bool),
	notices *noticeHub,
	l *log.Logger,
) *simbriefImport {
	return &simbriefImport{
		log:      l,
		appDir:   appDir(),
		routes:   func() (string, error) { return routesFolder(c, nil) },
		latest:   simbrief.New(userAgent()).Latest,
		saveFile: simbrief.Save,
		docs:     documentsDir,
		home:     os.UserHomeDir,
		served:   !c.noRoute,
		flight:   flight,
		clock:    time.Now,
		since:    time.Now(),
		notices:  notices,
		show:     showFile,
	}
}

// start imports in the background, unless an import of the tray's or
// the EFB app's runs already or the app is stopping, and tells report
// what happened, with whether it is an error, unless the app stops
// meanwhile. A look of the watch's running is ended first, see take.
func (s *simbriefImport) start(report func(text string, isErr bool)) {
	s.startWith(func(text string, isErr bool, _ string) { report(text, isErr) })
}

// importTitle is the title of the balloon of Import latest SimBrief plan
// of the tray.
const importTitle = "SimBrief plan"

// forTray is Import latest SimBrief plan of the tray, see start: what
// fits a balloon whole, without a warning that the plan may not be the
// one wanted, see check, is told in one, whose click shows the file
// saved, or kept, in Explorer, as a reply to the click, see
// noticeHub.reply; anything else in a box, an error's through report,
// a file's saved or kept through saved, which offers to open its folder,
// so that nothing is cut.
func (s *simbriefImport) forTray(
	report func(text string, isErr bool),
	saved func(text, folder string),
) {
	s.startWith(func(text string, isErr bool, file string) {
		switch {
		case isErr:
			report(text, true)
		case len(text) < tray.MaxBalloon && !strings.HasPrefix(text, checkText):
			s.notices.reply(&tray.Balloon{
				Title: importTitle, Text: text, Warning: false, Show: s.showing(file),
			})
		case file != "":
			saved(text, filepath.Dir(file))
		default:
			report(text, false)
		}
	})
}

// showing is what shows file in Explorer, nil for "".
func (s *simbriefImport) showing(file string) func() error {
	show := s.show
	if show == nil {
		show = showFile
	}

	return showingFile(show, file)
}

// startWith is start, which tells report also the file saved or kept,
// "" for none, see now.
func (s *simbriefImport) startWith(report func(text string, isErr bool, file string)) {
	s.mu.Lock()
	closed, busy := s.closed, s.cancel != nil && s.looking == nil
	s.mu.Unlock()

	switch {
	case closed:
		return
	case busy:
		report(importingText, false, "")

		return
	}

	file := ""

	s.work.run(func() (string, bool) {
		ctx, cancel := context.WithTimeout(context.Background(), importWait)
		defer cancel()

		err := s.take(cancel)

		switch {
		case errors.Is(err, routeserver.ErrImporting):
			return importingText, false
		case err != nil:
			return "", false
		}

		text, isErr, saved := s.nowTaken(ctx)

		s.mu.Lock()
		closed := s.closed
		s.mu.Unlock()

		// The app is stopping: nobody is told, e.g. of the import ended
		// for it.
		if closed {
			s.log.Printf("simbrief: not shown, stopping: %s", text)

			return "", false
		}

		file = saved

		return text, isErr
	}, func(text string, isErr bool) { report(text, isErr, file) })
}

// nowTaken is nowFile, then release, also should it panic.
func (s *simbriefImport) nowTaken(ctx context.Context) (string, bool, string) {
	defer s.release()

	return s.nowFile(ctx)
}

// take claims the import that runs at a time for one of the tray's or
// the EFB app's, ended by cancel. A look of the watch's running is ended
// and waited for first, as it imports only a new plan, where the pilot
// asks for the latest: routeserver.ErrImporting is only another import of
// the tray's or the EFB app's running, and routeserver.ErrStopping once
// closed.
func (s *simbriefImport) take(cancel context.CancelFunc) error {
	for {
		s.mu.Lock()

		switch {
		case s.closed:
			s.mu.Unlock()

			return routeserver.ErrStopping
		case s.looking != nil:
			done, stop := s.looking, s.cancel
			s.mu.Unlock()

			stop()
			<-done

			continue
		case s.cancel != nil:
			s.mu.Unlock()

			return routeserver.ErrImporting
		}

		s.cancel = cancel
		s.mu.Unlock()

		return nil
	}
}

// release ends what take, or a look of the watch's, claimed.
func (s *simbriefImport) release() {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.cancel = nil

	if s.looking != nil {
		close(s.looking)
		s.looking = nil
	}
}

// forEFB imports for the EFB app's Import latest SimBrief plan, see
// routeserver.Importer: as start does for the tray, but now, within ctx,
// and with the same texts, without the paths of the user's folders, see
// efbText. While an import of the tray's or another of the EFB app's
// runs, it is routeserver.ErrImporting, and routeserver.ErrStopping once
// closed; a look of the watch's running is ended first, see take.
func (s *simbriefImport) forEFB(ctx context.Context) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, importWait)
	defer cancel()

	err := s.take(cancel)
	if err != nil {
		return "", err
	}

	// Also should the import panic, which net/http recovers from: else
	// no other could run until the app restarts.
	defer s.release()

	var (
		text  string
		isErr bool
	)

	if !s.work.runNow(func() {
		s.log.Printf("simbrief: the EFB app asked for the latest plan")

		text, isErr = s.now(ctx)
	}) {
		return "", routeserver.ErrStopping
	}

	text = s.efbText(text)
	if isErr {
		return "", importError(text)
	}

	return text, nil
}

// importError is why an import for the EFB app saved nothing, as the tray
// tells it.
type importError string

func (e importError) Error() string { return string(e) }

// close imports nothing more, ends the import running, and returns once
// it ended.
func (s *simbriefImport) close() {
	s.mu.Lock()
	s.closed = true

	if s.cancel != nil {
		s.cancel()
	}
	s.mu.Unlock()

	s.work.close()
}

// now imports, and returns what to tell, with whether it is an error.
func (s *simbriefImport) now(ctx context.Context) (string, bool) {
	text, isErr, _ := s.nowFile(ctx)

	return text, isErr
}

// nowFile is now, and the file saved, or kept, "" for none.
func (s *simbriefImport) nowFile(ctx context.Context) (string, bool, string) {
	u, userFile, err := simbriefUser(s.appDir)

	switch {
	case errors.Is(err, errNoUserFile):
		s.log.Printf("simbrief: no user in %s", userFile)

		return userErrText(err), true, ""
	case errors.Is(err, errNoAppDir):
		s.log.Printf("simbrief: no user: %v", err)

		return userErrText(err), true, ""
	case err != nil:
		s.log.Printf("simbrief: %v", err)

		return userErrText(err), true, ""
	}

	dir, err := s.routes()
	if err == nil {
		err = isFolder(dir)
	}

	if err != nil {
		s.log.Printf("simbrief: SkyDemon's Routes folder: %v", err)

		return "SkyDemon's Routes folder isn't there: " + prose.FullStop(err) +
			" Save a route in SkyDemon once, or set the folder in Settings.", true, ""
	}

	s.log.Printf("simbrief: fetching the latest plan of %v", u)

	plan, err := s.latest(ctx, u)
	if err != nil {
		s.log.Printf("simbrief: %v, user in %s", err, userFile)

		return fetchFailedText(err), true, ""
	}

	// Once for each import, to compare with SimBrief's plan.
	s.log.Printf("simbrief: plan %s as read: %s", orDash(plan.ID), orDash(plan.Read))

	file := filepath.Join(dir, simbrief.FileName)

	if text, kept := s.keep(dir, plan); kept {
		// Told so: the watch doesn't tell it again, see tellKept.
		s.seenNow(plan, u)
		s.noteKept(plan, u)

		return text, false, file
	}

	done, isErr := s.save(ctx, dir, plan)
	if isErr {
		return done.text, true, ""
	}

	s.seenNow(plan, u)

	return done.text, false, filepath.Join(dir, done.name)
}

// keep reports whether plan is kept from being saved into SkyDemon's
// routes folder dir, as simbrief.FileName there holds it, but changed
// since it was written, e.g. saved in SkyDemon with another level, and
// what to tell: saving it again would undo the pilot's changes. A newer
// plan replaces the file, as ever.
func (s *simbriefImport) keep(dir string, plan *simbrief.Plan) (string, bool) {
	if !simbrief.Edited(dir, recordFile(s.appDir), plan) {
		return "", false
	}

	s.log.Printf("simbrief: plan %s %s not saved again: %s holds it, changed since it was "+
		"written, e.g. saved in SkyDemon, so it is kept", orDash(plan.ID), plan.Name(),
		simbrief.FileName)

	return fmt.Sprintf(keptText, plan.Name(), simbrief.FileName), true
}

// saved is what save tells of a plan: text, as savedText makes it, the
// file's name and the notes of the plan, e.g. its SID and STAR; or, not
// saved, why, err, and text saying so.
type saved struct {
	text, name, notes string
	err               error
}

// isFolder is an error unless dir is a folder.
func isFolder(dir string) error {
	info, err := os.Stat(dir)

	switch {
	case err != nil:
		return err
	case !info.IsDir():
		return fmt.Errorf("%s %w", dir, fileio.ErrNotDir)
	}

	return nil
}

// save writes plan into SkyDemon's routes folder dir, as
// simbrief.FileName, for its aircraft in SkyDemon, with the cruise profile
// of the pilot's newest route with it, looked for within ctx, else the
// one closest to SimBrief's, and its alternate, and returns what to tell: the plan and
// the file, the SID and STAR left out, the cruise profile, and the
// alternate. SimBrief's fuel and payload aren't taken: SkyDemon loads the
// aircraft's defaults, as for a route planned in it. It also returns the
// file's name and the notes, see saved.
func (s *simbriefImport) save(ctx context.Context, dir string, plan *simbrief.Plan) (saved, bool) {
	done, isErr := s.write(dir, plan, s.prepare(ctx, dir, plan))
	if isErr {
		s.log.Printf("simbrief: %v", done.err)
	}

	return done, isErr
}

// prepared is what save writes a plan with, see prepare: the aircraft in
// SkyDemon, nil for none, with its loading defaults, the notes, and the
// aircraft as the log names it.
type prepared struct {
	ref             *flightplan.Aircraft
	notes, aircraft string
}

// prepare is what save writes plan into dir with, the cruise profile
// looked for within ctx, see save; it writes nothing.
func (s *simbriefImport) prepare(ctx context.Context, dir string, plan *simbrief.Plan) prepared {
	aircraftDir := flightplan.AircraftFolder(dir)

	a, found, err := simbrief.Match(os.DirFS(aircraftDir), plan.Registration)
	if err != nil {
		s.log.Printf("simbrief: aircraft: %v", err)
	}

	var ref *flightplan.Aircraft

	notes := noAircraftText
	aircraft := "no aircraft of its registration in " + aircraftDir

	if found {
		ref, notes = &a, ""
		if cruise := simbrief.PickCruise(plan, &a, s.newestCruise(ctx, dir, &a)); cruise != "" {
			notes = " " + cruise
		}

		aircraft = fmt.Sprintf("aircraft %q (%s)", a.Name,
			ident.OneLine(a.Registration, len(a.Registration)))
	}

	notes += alternateText(plan, found)

	if proc := plan.Procedures.String(); proc != "" {
		notes = " " + proc + "." + notes
	}

	return prepared{ref: ref, notes: notes, aircraft: aircraft}
}

// write writes plan into dir as p says, see save.
func (s *simbriefImport) write(dir string, plan *simbrief.Plan, p prepared) (saved, bool) {
	name, notes := simbrief.FileName, p.notes
	err := s.saveFile(dir, plan, p.ref, recordFile(s.appDir), s.log)

	switch {
	case errors.Is(err, simbrief.ErrNotRecorded):
		// Saved all the same; only counted as the pilot's route, and its
		// alternate not withheld.
		s.log.Printf("simbrief: %s: %v", name, err)

		if plan.Alternate != nil {
			notes += unrecordedText
		}
	case err != nil:
		// Logged by the caller: the watch's import logs it once for each
		// plan, see autoSave.
		return saved{text: "Couldn't save the plan to SkyDemon's Routes folder: " +
			prose.FullStop(err) + blockedText(err, dir, s.docs), err: err}, true
	}

	s.log.Printf("simbrief: plan %s %s-%s, %d points at %d ft, %s, saved as %s;%s",
		plan.ID, plan.Origin, plan.Destination, len(plan.Points), plan.LevelFt, p.aircraft,
		filepath.Join(dir, name), notes)

	return saved{text: s.savedText(plan, name, notes), name: name, notes: notes}, false
}

// newestCruise is the cruise profile of the pilot's newest route in
// SkyDemon's routes folder dir with aircraft a, see simbrief.NewestCruise,
// which the log names, or why it couldn't be looked for.
func (s *simbriefImport) newestCruise(
	ctx context.Context,
	dir string,
	a *flightplan.Aircraft,
) simbrief.RouteCruise {
	newest, err := simbrief.NewestCruise(ctx, dir, recordFile(s.appDir), a,
		s.clock().Add(clockSkew))

	switch {
	case err != nil:
		s.log.Printf("simbrief: the cruise profile of the newest route: %v", err)
	case newest.Profile != "":
		s.log.Printf("simbrief: the newest route with that aircraft, %s, names cruise profile %q",
			newest.File, newest.Profile)
	}

	return newest
}
