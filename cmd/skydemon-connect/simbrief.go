package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/position"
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

// simbriefWithheld is the route server's Config.Withheld of the import's
// record in dir, nil without dir: the alternates of the routes the import
// wrote, their points unchanged since, which the route server never
// hands out by itself.
func simbriefWithheld(dir string) func(path string, routes []flightplan.Route) []int {
	if dir == "" {
		return nil
	}

	record := recordFile(dir)

	return func(path string, routes []flightplan.Route) []int {
		return simbrief.Withheld(record, path, routes)
	}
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
// in appDir, the sim's aircraft where flight, nil for none, says.
func newSimBriefImport(
	c *config,
	flight func() (position.Flight, bool),
	l *log.Logger,
) *simbriefImport {
	return &simbriefImport{
		log:    l,
		appDir: appDir(),
		routes: func() (string, error) { return routesFolder(c) },
		latest: simbrief.New(userAgent()).Latest,
		docs:   documentsDir,
		home:   os.UserHomeDir,
		served: !c.noRoute,
		flight: flight,
		clock:  time.Now,
	}
}

// Texts of Import latest SimBrief plan.
const (
	importingText = "Your latest SimBrief plan is being imported."
	// savedText is of the plan, see planText, and the file's name.
	savedText = "Saved SimBrief's plan %s as %s in SkyDemon's Routes folder: open it in SkyDemon."
	// checkText starts the warning of a plan that may not be the one
	// flown, see check.
	checkText = "Check it is the plan you want: "
	// noAircraftText follows savedText for a plan whose registration
	// none of SkyDemon's aircraft has, and so no fuel and payload.
	noAircraftText = " No aircraft of its registration in SkyDemon, so no fuel and payload: " +
		"pick the aircraft in SkyDemon."
	// unrecordedText follows the alternate's text where the record of
	// the file couldn't be written, so that the route server doesn't
	// know the alternate's route, see simbrief.Withheld.
	unrecordedText = " SkyDemonConnect couldn't note the file as its own, so the " +
		"alternate's route is handed out as any route of several, after landing at the " +
		"destination."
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

	// Once for each import, to compare with SimBrief's plan.
	s.log.Printf("simbrief: plan %s as read: %s", orDash(plan.ID), orDash(plan.Read))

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
// SkyDemon, with its fuel and payload and the cruise profile closest to
// SimBrief's, and its alternate, and returns what to tell: the plan and
// the file, the SID and STAR left out, how the fuel and payload went in,
// the cruise profile, and the alternate.
func (s *simbriefImport) save(dir string, plan *simbrief.Plan) (string, bool) {
	aircraftDir := flightplan.AircraftFolder(dir)

	a, found, err := simbrief.Match(os.DirFS(aircraftDir), plan.Registration)
	if err != nil {
		s.log.Printf("simbrief: aircraft: %v", err)
	}

	var (
		ref             *route.Aircraft
		loads, altLoads []route.Load
	)

	// Without the aircraft, no fuel and payload: its loading points name
	// them.
	notes := noAircraftText
	aircraft := "no aircraft of its registration in " + aircraftDir

	if found {
		var told []string

		loads, told = simbrief.Loads(plan, &a)
		if cruise := simbrief.PickCruise(plan, &a); cruise != "" {
			told = append(told, cruise)
		}

		ref, notes = &a.Aircraft, " "+strings.Join(told, " ")

		if plan.Alternate != nil {
			altLoads = simbrief.AlternateLoads(plan, &a)
		}

		aircraft = fmt.Sprintf("aircraft %q (%s)", a.Name,
			ident.OneLine(a.Registration, len(a.Registration)))
	}

	notes += alternateText(plan, found)

	if proc := plan.Procedures.String(); proc != "" {
		notes = " " + proc + "." + notes
	}

	name, err := simbrief.Save(dir, plan, ref, loads, altLoads, recordFile(s.appDir), s.log)

	switch {
	case errors.Is(err, simbrief.ErrNotRecorded):
		// Saved all the same; only never replaced by a later import, and
		// its alternate not withheld.
		s.log.Printf("simbrief: %s: %v", name, err)

		if plan.Alternate != nil {
			notes += unrecordedText
		}
	case err != nil:
		s.log.Printf("simbrief: %v", err)

		return "Couldn't save the plan to SkyDemon's Routes folder: " + win.FullStop(err) +
			blockedText(err, dir, s.docs), true
	}

	s.log.Printf("simbrief: plan %s %s-%s, %d points at %d ft, %s, saved as %s;%s",
		plan.ID, plan.Origin, plan.Destination, len(plan.Points), plan.LevelFt, aircraft,
		filepath.Join(dir, name), notes)

	return s.savedText(plan, name, notes), false
}

// savedText is what to tell of plan saved as the file name, with notes:
// a warning first, see check, which the log has too, then savedText,
// the notes and, while served, servedText.
func (s *simbriefImport) savedText(plan *simbrief.Plan, name, notes string) string {
	text := fmt.Sprintf(savedText, s.planText(plan), name) + notes
	if s.served {
		text += servedText
	}

	if check := s.check(plan); check != "" {
		s.log.Printf("simbrief: %s", check)

		text = check + " " + text
	}

	return text
}

// orDash is s, "-" for "".
func orDash(s string) string {
	if s == "" {
		return "-"
	}

	return s
}

// planText is plan as savedText names it: its departure and
// destination, and how long ago SimBrief made it, if it says, e.g.
// "EDDK–EDLN, made 3 days ago,".
func (s *simbriefImport) planText(plan *simbrief.Plan) string {
	if plan.Generated.IsZero() {
		return plan.Name()
	}

	return plan.Name() + ", made " + ageText(s.clock().Sub(plan.Generated)) + ","
}

// ageText is how long ago an age of d was, e.g. "3 days ago": "just now"
// under a minute, also ahead of the PC's clock.
func ageText(d time.Duration) string {
	const day = 24 * time.Hour

	switch {
	case d < time.Minute:
		return "just now"
	case d < time.Hour:
		return countText(int(d/time.Minute), "minute") + " ago"
	case d < 2*day:
		return countText(int(d/time.Hour), "hour") + " ago"
	}

	return countText(int(d/day), "day") + " ago"
}

// countText is n of what, e.g. "1 hour" or "3 days".
func countText(n int, what string) string {
	if n == 1 {
		return "1 " + what
	}

	return strconv.Itoa(n) + " " + what + "s"
}

// staleAfter is how old a plan is warned of, see check: older than a
// flight planned for the same day.
const staleAfter = 12 * time.Hour

// check warns of a plan that may not be the one the pilot means to fly,
// though it is saved all the same: one SimBrief made more than staleAfter
// ago, or one whose departure is more than routeserver.NearStartNM from
// the sim's aircraft on the ground, as the route server has it, as for a
// route's start; "" for none.
func (s *simbriefImport) check(plan *simbrief.Plan) string {
	var why []string

	if !plan.Generated.IsZero() && s.clock().Sub(plan.Generated) > staleAfter {
		why = append(why, "it is more than 12 hours old")
	}

	if nm, ok := s.awayNM(plan); ok {
		why = append(why, "the aircraft is on the ground "+nmText(nm)+" from "+
			orZZZZ(plan.Origin)+", its departure")
	}

	if len(why) == 0 {
		return ""
	}

	return checkText + strings.Join(why, ", and ") + "."
}

// tenthsNM are what nmText rounds up to.
const tenthsNM = 10

// nmText is a distance of nm, more than routeserver.NearStartNM, rounded
// up to a tenth, e.g. "5.1 NM": never the 5 NM it is more than.
func nmText(nm float64) string {
	return strconv.FormatFloat(math.Ceil(nm*tenthsNM)/tenthsNM, 'f', 1, 64) + " NM"
}

// awayNM is how far, in NM, the sim's aircraft on the ground is from
// plan's departure, ok if more than routeserver.NearStartNM: not without
// a flight or its position, nor in the air.
func (s *simbriefImport) awayNM(plan *simbrief.Plan) (float64, bool) {
	if s.flight == nil || len(plan.Points) == 0 {
		return 0, false
	}

	f, ok := s.flight()

	sample := f.Sample
	if !ok || !sample.OnGround || !position.ValidLatLon(sample.Lat, sample.Lon) ||
		sample.IsNullIsland() {
		return 0, false
	}

	start := plan.Points[0]
	m := position.DistanceM(sample.Lat, sample.Lon, start.Lat, start.Lon)

	return m / position.MetersPerNM, m > routeserver.NearStartNM*position.MetersPerNM
}

// orZZZZ is an ICAO code, ZZZZ for "".
func orZZZZ(code string) string {
	if code == "" {
		return "ZZZZ"
	}

	return code
}

// alternateText is what to tell of plan's alternate, its second route,
// with its cruise profile and fuel, of SkyDemon's aircraft found or not:
// "" without one.
func alternateText(plan *simbrief.Plan, found bool) string {
	alt := plan.Alternate
	if alt == nil {
		if altErr, ok := errors.AsType[*simbrief.AlternateError](plan.AlternateErr); ok {
			return " The alternate " + orZZZZ(altErr.Ident) + " is left out: " +
				win.FullStop(altErr.Err)
		}

		return ""
	}

	text := " The alternate " + orZZZZ(alt.Ident) + " is its second route, from " +
		orZZZZ(plan.Destination)
	if proc := alt.Procedures.String(); proc != "" {
		text += ", " + proc
	}

	text += "."

	if c := alt.Cruise.String(); found && c != "" {
		text += " The alternate's cruise profile: " + c + "."
	}

	switch {
	case !found:
	case plan.LandingFuelKnown:
		text += " The alternate's fuel: SimBrief's " + simbrief.AmountText(plan.LandingFuelKg) +
			" kg left on landing."
	default:
		text += " The alternate's tanks are as SkyDemon fills them: SimBrief's plan gives no " +
			"landing fuel."
	}

	return text
}
