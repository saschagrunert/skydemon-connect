package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/win"
)

const (
	// simbriefUserFile holds the pilot's SimBrief username or pilot ID, on
	// its first line, in appDir. There is no flag for it, as for the
	// openAIP key: flags end up in exe.xml and in the log.
	simbriefUserFile = "simbrief-user.txt"
	// simbriefRecordFile, in appDir, records the routes the import wrote,
	// which it may replace while they are unchanged.
	simbriefRecordFile = "simbrief-written.json"
	// importWait bounds an import, SimBrief's answer and the file
	// written.
	importWait = time.Minute
)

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

// simbriefImport imports the pilot's latest SimBrief plan into SkyDemon's
// routes, for the tray: one at a time, in the background.
type simbriefImport struct {
	log *log.Logger
	// appDir holds simbriefUserFile and simbriefRecordFile; "" for none.
	appDir string
	// routes is the folder of SkyDemon's routes, see routesFolder.
	routes func() (string, error)
	// latest fetches the user's latest plan: simbrief.Client's, or a
	// test's.
	latest func(context.Context, simbrief.User) (*simbrief.Plan, error)
	// docs is the Documents folder, for blockedText: documentsDir, or a
	// test's.
	docs func() (string, error)
	// served: SkyDemon routes are on, which hand the plan saved, the
	// newest route, to the avionics and the EFB app.
	served bool
	// work runs the import.
	work background

	mu sync.Mutex
	// cancel ends the import running, nil without.
	cancel context.CancelFunc
	// closed: the app is stopping, nothing more is imported.
	closed bool
}

// newSimBriefImport imports into c's routes folder, with the user's file
// in appDir.
func newSimBriefImport(c *config, l *log.Logger) *simbriefImport {
	return &simbriefImport{
		log:    l,
		appDir: appDir(),
		routes: func() (string, error) { return routesFolder(c) },
		latest: simbrief.New(userAgent()).Latest,
		docs:   documentsDir,
		served: !c.noRoute,
	}
}

// Texts of Import latest SimBrief plan.
const (
	importingText = "Your latest SimBrief plan is being imported."
	savedText     = "Saved %s to SkyDemon's Routes folder: open it in SkyDemon."
	// servedText follows savedText while SkyDemon routes are on.
	servedText = " It is now the route the avionics and the EFB app get."
)

// start imports in the background, unless an import runs already or the
// app is stopping, and tells report what happened, with whether it is an
// error, unless the app stops meanwhile.
func (s *simbriefImport) start(report func(text string, isErr bool)) {
	s.mu.Lock()
	defer s.mu.Unlock()

	switch {
	case s.closed:
		return
	case s.cancel != nil:
		report(importingText, false)

		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), importWait)
	s.cancel = cancel

	s.work.run(func() (string, bool) {
		text, isErr := s.now(ctx)

		s.mu.Lock()
		s.cancel = nil
		closed := s.closed
		s.mu.Unlock()

		cancel()

		// The app is stopping: nobody is told, e.g. of the import ended
		// for it.
		if closed {
			s.log.Printf("simbrief: not shown, stopping: %s", text)

			return "", false
		}

		return text, isErr
	}, report)
}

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
	u, userFile, err := simbriefUser(s.appDir)

	switch {
	case errors.Is(err, errNoUserFile):
		s.log.Printf("simbrief: no user in %s", userFile)

		return "No SimBrief user set up: choose Settings → SimBrief user… in the " +
			"tray menu.", true
	case errors.Is(err, errNoAppDir):
		s.log.Printf("simbrief: no user: %v", err)

		return "No SimBrief user can be set up: Windows gives SkyDemonConnect no folder " +
			"for its settings (%LOCALAPPDATA%).", true
	case err != nil:
		s.log.Printf("simbrief: %v", err)

		return "Couldn't read your SimBrief user: " + win.FullStop(err), true
	}

	dir, err := s.routes()
	if err == nil {
		err = isFolder(dir)
	}

	if err != nil {
		s.log.Printf("simbrief: SkyDemon's Routes folder: %v", err)

		return "SkyDemon's Routes folder isn't there: " + win.FullStop(err) +
			" Save a route in SkyDemon once, or set the folder in Settings.", true
	}

	s.log.Printf("simbrief: fetching the latest plan of %v", u)

	plan, err := s.latest(ctx, u)
	if err != nil {
		s.log.Printf("simbrief: %v, user in %s", err, userFile)

		return fetchFailedText(err), true
	}

	return s.save(dir, plan)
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

// unreachableText is what the box says without an answer from SimBrief;
// the log has the error.
const unreachableText = "Couldn't reach SimBrief: check the internet connection, then try again."

// fetchFailedText says why SimBrief's plan didn't come.
func fetchFailedText(err error) string {
	switch {
	case errors.Is(err, simbrief.ErrNoPlan):
		return "SimBrief has no flight plan for your SimBrief user yet: generate one there first."
	case errors.Is(err, simbrief.ErrUnknownUser):
		return "SimBrief doesn't know your SimBrief user: check the username or pilot ID in " +
			"Settings → SimBrief user… in the tray menu."
	case errors.Is(err, simbrief.ErrRefused):
		return win.FullStop(err)
	case errors.Is(err, simbrief.ErrUnreachable):
		return unreachableText
	}

	return "Couldn't get your latest plan from SimBrief: " + win.FullStop(err)
}

// save writes plan into SkyDemon's routes folder dir, for its aircraft in
// SkyDemon, and returns what to tell.
func (s *simbriefImport) save(dir string, plan *simbrief.Plan) (string, bool) {
	aircraftDir := flightplan.AircraftFolder(dir)

	a, found, err := simbrief.Match(os.DirFS(aircraftDir), plan.Registration)
	if err != nil {
		s.log.Printf("simbrief: aircraft: %v", err)
	}

	var ref *route.Aircraft

	aircraft := "no aircraft of its registration in " + aircraftDir
	if found {
		ref, aircraft = &a, fmt.Sprintf("aircraft %q (%s)", a.Name,
			ident.OneLine(a.Registration, len(a.Registration)))
	}

	record := ""
	if s.appDir != "" {
		record = filepath.Join(s.appDir, simbriefRecordFile)
	}

	name, err := simbrief.Save(dir, plan, ref, record)

	switch {
	case errors.Is(err, simbrief.ErrNotRecorded):
		// Saved all the same; only never replaced by a later import.
		s.log.Printf("simbrief: %s: %v", name, err)
	case err != nil:
		s.log.Printf("simbrief: %v", err)

		return "Couldn't save the plan to SkyDemon's Routes folder: " + win.FullStop(err) +
			blockedText(err, dir, s.docs), true
	}

	s.log.Printf("simbrief: plan %s %s-%s, %d points at %d ft, %s, saved as %s",
		plan.ID, plan.Origin, plan.Destination, len(plan.Points), plan.LevelFt, aircraft,
		filepath.Join(dir, name))

	text := fmt.Sprintf(savedText, name)
	if s.served {
		text += servedText
	}

	return text, false
}
