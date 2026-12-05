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

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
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
	// written, the EFB app's as the route server does.
	importWait = routeserver.ImportWait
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
	// docs is the Documents folder, for blockedText and efbText:
	// documentsDir, or a test's; home the user's profile, for efbText:
	// os.UserHomeDir, or a test's.
	docs func() (string, error)
	home func() (string, error)
	// served: SkyDemon routes are on, which hand the plan saved, the
	// newest route, to the avionics and the EFB app.
	served bool
	// work runs the import, the tray's in the background, the EFB app's
	// in its request's.
	work background

	mu sync.Mutex
	// cancel ends the import running, the tray's or the EFB app's, nil
	// without.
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
		home:   os.UserHomeDir,
		served: !c.noRoute,
	}
}

// Texts of Import latest SimBrief plan.
const (
	importingText = "Your latest SimBrief plan is being imported."
	savedText     = "Saved %s to SkyDemon's Routes folder: open it in SkyDemon."
	// noAircraftText follows savedText for a plan whose registration
	// none of SkyDemon's aircraft has, and so no fuel and payload.
	noAircraftText = " No aircraft of its registration in SkyDemon, so no fuel and payload: " +
		"pick the aircraft in SkyDemon."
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

// forEFB imports for the EFB app's Import latest SimBrief plan, see
// routeserver.Importer: as start does for the tray, but now, within ctx,
// and with the same texts, without the paths of the user's folders, see
// efbText. While an import runs, the tray's or another, it is
// routeserver.ErrImporting, and routeserver.ErrStopping once closed.
func (s *simbriefImport) forEFB(ctx context.Context) (string, error) {
	s.mu.Lock()

	switch {
	case s.closed:
		s.mu.Unlock()

		return "", routeserver.ErrStopping
	case s.cancel != nil:
		s.mu.Unlock()

		return "", routeserver.ErrImporting
	}

	ctx, cancel := context.WithTimeout(ctx, importWait)
	s.cancel = cancel
	s.mu.Unlock()

	// Also should the import panic, which net/http recovers from: else
	// no other could run until the app restarts.
	defer func() {
		s.mu.Lock()
		s.cancel = nil
		s.mu.Unlock()

		cancel()
	}()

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

// localAppName stands for SkyDemonConnect's folder in %LOCALAPPDATA%, and
// profileName for the user's profile, in what the EFB app is told, see
// efbText.
const (
	localAppName = `%LOCALAPPDATA%\SkyDemonConnect`
	profileName  = "%USERPROFILE%"
)

// efbText is text, of now, for the EFB app: the Documents folder as
// documentsName, as inDocuments has it, appDir as localAppName and the
// user's profile, which holds both as a rule, as profileName, also in
// Windows' \\?\ form of a long path, so that no path in it holds the
// Windows user name, e.g. one of a Routes folder that isn't there: any
// MSFS package may ask as the EFB app does, and read the answer. The log
// has them in full.
func (s *simbriefImport) efbText(text string) string {
	// A folder not known is in no text.
	docs, _ := s.docs()
	home, _ := s.home()

	text = withoutDocuments(text, docs)
	text = withoutFolder(text, s.appDir, localAppName)

	return withoutFolder(text, home, profileName)
}

// withoutFolder is text with dir, also in Windows' \\?\ form of a long
// path, as name, whatever its case, as Windows takes a path typed in
// another; text as it is without dir.
func withoutFolder(text, dir, name string) string {
	if dir == "" {
		return text
	}

	text = replaceFold(text, `\\?\`+dir, name)

	return replaceFold(text, dir, name)
}

// replaceFold is text with each old, whatever its case, as repl.
func replaceFold(text, old, repl string) string {
	var b strings.Builder

	for i := 0; i < len(text); {
		if end := i + len(old); end <= len(text) && strings.EqualFold(text[i:end], old) {
			b.WriteString(repl)

			i = end

			continue
		}

		b.WriteByte(text[i])
		i++
	}

	return b.String()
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
// SkyDemon, with its fuel and payload, and returns what to tell: the
// file, the SID and STAR left out, and how the fuel and payload went in.
func (s *simbriefImport) save(dir string, plan *simbrief.Plan) (string, bool) {
	aircraftDir := flightplan.AircraftFolder(dir)

	a, found, err := simbrief.Match(os.DirFS(aircraftDir), plan.Registration)
	if err != nil {
		s.log.Printf("simbrief: aircraft: %v", err)
	}

	var (
		ref   *route.Aircraft
		loads []route.Load
	)

	// Without the aircraft, no fuel and payload: its loading points name
	// them.
	notes := noAircraftText
	aircraft := "no aircraft of its registration in " + aircraftDir

	if found {
		var told []string

		loads, told = simbrief.Loads(plan, &a)
		ref, notes = &a.Aircraft, " "+strings.Join(told, " ")
		aircraft = fmt.Sprintf("aircraft %q (%s)", a.Name,
			ident.OneLine(a.Registration, len(a.Registration)))
	}

	if proc := plan.Procedures.String(); proc != "" {
		notes = " " + proc + "." + notes
	}

	record := ""
	if s.appDir != "" {
		record = filepath.Join(s.appDir, simbriefRecordFile)
	}

	name, err := simbrief.Save(dir, plan, ref, loads, record)

	switch {
	case errors.Is(err, simbrief.ErrNotRecorded):
		// Saved all the same; only never replaced by a later import.
		s.log.Printf("simbrief: %s: %v", name, err)
	case err != nil:
		s.log.Printf("simbrief: %v", err)

		return "Couldn't save the plan to SkyDemon's Routes folder: " + win.FullStop(err) +
			blockedText(err, dir, s.docs), true
	}

	s.log.Printf("simbrief: plan %s %s-%s, %d points at %d ft, %s, saved as %s;%s",
		plan.ID, plan.Origin, plan.Destination, len(plan.Points), plan.LevelFt, aircraft,
		filepath.Join(dir, name), notes)

	text := fmt.Sprintf(savedText, name) + notes
	if s.served {
		text += servedText
	}

	return text, false
}
