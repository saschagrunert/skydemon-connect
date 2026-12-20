// Package gtn writes the route last saved in SkyDemon as a Garmin flight
// plan for the TDS GTNXi, which imports .gfp files from its FPL folder,
// and the names of its points as the GTN's user waypoints, which it
// imports from user.wpt in the folder above.
//
// SkyDemon saves positions only, so each of its aerodromes is looked up
// among the sim's airports by its position. A point that is the sim's own
// waypoint, VOR or NDB, as the route server found, goes by its ident, as
// a waypoint of the GTN's own database, and needs no user waypoint.
package gtn

import (
	"errors"
	"fmt"
	"io/fs"
	"log"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

// Name is the flight plan's name in the GTN's import list. One fixed file:
// the GTN lists at most 50, and a "-" or a space in the name can hide its
// Import key.
const Name = "SKYDEMON"

const (
	minutesPerDeg = 60
	// tenthsPerDegree: GFP positions are degrees and minutes to a tenth.
	tenthsPerDegree = minutesPerDeg * 10
	latDegWidth     = 2
	lonDegWidth     = 3
	// skyDemonDecimals is how SkyDemon rounds positions before writing
	// them, as its GFP export shows.
	skyDemonDecimals = 1e6
	// retryAfter is when a failed write is tried again, e.g. one the GTN
	// held the file during; each failure in a row doubles it, up to
	// maxRetryAfter, as one that keeps failing, e.g. a read-only plan,
	// may never work.
	retryAfter    = 5 * time.Second
	maxRetryAfter = 5 * time.Minute
	// maxPlan is far more than any plan: SkyDemon's routes are a few KiB.
	maxPlan = 64 << 10
	// planStart starts a plan's points, see planPoints, and pointSep parts
	// them.
	planStart = "FPN/RI:F:"
	pointSep  = ":F:"
	// maxLoggedIdents is how many of the idents of the sim's fixes the
	// log lists of a plan, see via.
	maxLoggedIdents = 20
)

var (
	// ErrLinked is why CheckFolder finds a folder unsafe: one on its path
	// is a link.
	ErrLinked = errors.New("is a link, e.g. a junction")
	// errNotTrusted is why CheckFolder finds a folder unsafe: other users
	// of the PC may replace one below %PROGRAMDATA%.
	errNotTrusted = errors.New("may be replaced by others than Administrators, SYSTEM and " +
		"this user")
)

// CheckFolder returns why dir, the FPL folder below programData, see
// Folder, isn't safe for a copy run as administrator to write to, nil if
// it is. Other users of the PC can make folders in %PROGRAMDATA%: a
// junction there, followed with the administrators' rights, could lead
// the plan anywhere. So no folder on dir's path may be a link, e.g. a
// junction, as linked tells, as fileio.IsLink does, and none below
// programData may be one that others, as others tells, may replace, or
// what is in it, by its owner or access list, e.g. one an administrator
// made that grants Users Modify: they could swap a folder in it for a
// junction. Adding files and folders, which every user may in a folder
// made in %PROGRAMDATA%, isn't counted, though it lets them make an empty
// folder a junction: the writes hold the folder open, which refuses a
// link there, see checkDir. others names them, none for none, as
// win.OthersWhoCanReplace does; nil checks the links below programData
// only, as for a copy not run as administrator, which writes with its
// user's rights, but shouldn't be led by another user's junction into a
// folder only it may write to.
func CheckFolder(
	programData, dir string,
	linked func(path string) (bool, error),
	others func(path string) ([]string, error),
) error {
	top := filepath.Clean(programData)
	below := true

	for p := filepath.Clean(dir); ; p = filepath.Dir(p) {
		if strings.EqualFold(p, top) {
			below = false
		}

		// %PROGRAMDATA% itself may be a link, e.g. moved to another
		// drive: only an administrator could make it one, and a copy not
		// run as administrator can't be led anywhere its user may not
		// write.
		if !below && others == nil {
			return nil
		}

		err := checkPath(p, linked, others, below)
		if err != nil {
			return err
		}

		if filepath.Dir(p) == p {
			return nil
		}
	}
}

// checkPath is CheckFolder of the folder p on the way, below programData
// with below: no link, nor, below it, one others may replace.
func checkPath(
	p string,
	linked func(path string) (bool, error),
	others func(path string) ([]string, error),
	below bool,
) error {
	link, err := linked(p)

	switch {
	case err != nil:
		return fmt.Errorf("link: %w", err)
	case link:
		return fmt.Errorf("%s %w", p, ErrLinked)
	case !below || others == nil:
		return nil
	}

	who, err := others(p)

	switch {
	case err != nil:
		return fmt.Errorf("who may replace %s: %w", p, err)
	case len(who) > 0:
		return fmt.Errorf("%s %w: %s", p, errNotTrusted, strings.Join(who, ", "))
	}

	return nil
}

// Folder is the TDS GTNXi's FPL folder below programData, where the
// %PROGRAMDATA% environment variable points; "" when the GTNXi isn't
// installed.
func Folder(programData string) string {
	dir := filepath.Join(programData, "TDS", "GTNXi", "FPL")
	if !filepath.IsAbs(dir) {
		return ""
	}

	fi, err := os.Stat(dir)
	if err != nil || !fi.IsDir() {
		return ""
	}

	return dir
}

// Writer writes the route as Name.gfp into a folder, and its points'
// names as WaypointsName into the folder above, whenever the route, its
// names or the airports change.
type Writer struct {
	log *log.Logger
	dir string
	// check returns why dir isn't safe to write to, before each write;
	// nil checks nothing.
	check func(dir string) error

	// mu is held while writing too: it puts the writes in order, so that
	// the files end with the newest route's, and what they hold, see
	// written and waypoints, stays as they were written. Ready, which
	// the tray asks, doesn't take it.
	mu       sync.Mutex
	route    *route.Route
	airports []position.Airport
	// file are the routes of route's file the user waypoints are of, in
	// its order, route among them, see SetFileRoute; handed are the
	// routes of it handed over as the route, by ID, with the names they
	// had as last handed over.
	file   []*route.Route
	handed map[string]*route.Route
	// written is the plan last written, "" before the first; kept is set
	// while it is the plan the file was kept instead of, which a whole
	// list of airports writes all the same.
	written string
	kept    bool
	// The files as last written or kept, also for Ready.
	planFile, waypointsFile fs.FileInfo
	// oldFallbackDone is set once the fallback plan of a version before
	// is gone or left alone, see removeOldFallback, and oldFallbackFailed
	// once a failure to remove it was logged.
	oldFallbackDone   bool
	oldFallbackFailed bool
	// waypoints is the file of user waypoints last written, see
	// FileWaypoints, "" for none, and waypointsSet whether the file is as
	// it says, written or removed: not before the first write, nor while
	// one not SkyDemonConnect's is there.
	waypoints    string
	waypointsSet bool
	// waypointsKept is set while the file is one kept instead, see
	// writeWaypoints, which a whole list of airports writes all the same.
	waypointsKept bool
	// named is whether the route's names are all in, see SetFileRoute;
	// namesWait, unless nil, writes the user waypoints without them once
	// maxNamesWait is over, and waitedOut is set once it was, until another
	// route or the names come. waits counts the waits set, so that one
	// stopped too late is told from the one pending.
	named     bool
	namesWait *time.Timer
	waitedOut bool
	waits     uint64
	// retry is the pending retry of a failed write, nil without one, due
	// at retryAt; retryIn is the waits for the retries in a row. retries
	// counts the retries set, so that one stopped too late is told from
	// the one pending. failed and failedWaypoints are the plan and the
	// file of user waypoints whose failure was logged, see failedWrite, to
	// log each once.
	retry           *time.Timer
	retryAt         time.Time
	retryIn         throttle.Backoff
	retries         uint64
	failed          string
	failedWaypoints string
	// closed: no more writes, nor retries.
	closed bool
	// trusted, unless nil, reports whether a file is the user's,
	// Administrators' or SYSTEM's, see SetOwnerCheck; warnings are what to
	// tell, until NextWarning took them, warned that a plan the Writer
	// couldn't replace was told, until a write works, and
	// foreignWaypoints that a file of user waypoints not SkyDemonConnect's
	// was, until it is gone.
	trusted          func(path string) (bool, error)
	warnings         []warning
	warned           bool
	foreignWaypoints bool
	// refusedTold is set once a write a copy run as administrator
	// refused was told, see RefusedText, until a write works; failingTold
	// once a retry of a write failed too, see FailingText, until a write
	// works; retrying is set while a retry writes, see again.
	refusedTold, failingTold, retrying bool

	// ready is what Ready tells by, as the last write left it, read without
	// mu.
	ready atomic.Pointer[readiness]
}

// NewChecked returns a Writer into dir that asks check, unless nil, before
// each write whether dir is safe to write to, e.g. CheckFolder's for a
// copy run as administrator: the folder may change while it runs. A
// folder found unsafe fails the write, which is logged and tried again,
// as any.
func NewChecked(dir string, check func(dir string) error, l *log.Logger) *Writer {
	return &Writer{
		log: l, dir: dir, check: check,
		retryIn: throttle.Backoff{Min: retryAfter, Max: maxRetryAfter},
	}
}

// SetOwnerCheck makes the Writer tell, see NextWarning, of a file it couldn't
// replace that trusted says another user of the PC made: the GTN may load
// that user's route. The folder is shared with the PC's other users,
// who may put a file there before SkyDemonConnect does, which a copy not
// run as administrator then can't replace. A file of user waypoints such
// a user made is never SkyDemonConnect's, see FileWaypoints.
func (w *Writer) SetOwnerCheck(trusted func(path string) (bool, error)) {
	w.mu.Lock()
	defer w.mu.Unlock()

	w.trusted = trusted
}

// warning is a warning of NextWarning, failing whether it is
// FailingText.
type warning struct {
	text    string
	failing bool
}

// NextWarning returns, once, what to tell the pilot of the GTN's files,
// "" for nothing: a plan another user of the PC made, which can't be
// replaced, see SetOwnerCheck, a file of user waypoints not
// SkyDemonConnect's, which is left alone, writes a copy run as
// administrator refuses, see RefusedText, or a write that keeps failing,
// see FailingText, which it reports: that is over once Failing no
// longer says so. Each is returned on its own, the first first.
func (w *Writer) NextWarning() (string, bool) {
	w.mu.Lock()
	defer w.mu.Unlock()

	if len(w.warnings) == 0 {
		return "", false
	}

	next := w.warnings[0]
	w.warnings = w.warnings[1:]

	return next.text, next.failing
}

// Failing reports whether a write keeps failing, as FailingText tells:
// until a write works.
func (w *Writer) Failing() bool {
	w.mu.Lock()
	defer w.mu.Unlock()

	return w.failingTold
}

// Ready is what the tray tells of the GTN's files once they hold the
// route, "" before, while a write is to be tried again, or while the
// user waypoints wait for the points' names: e.g. "GTN: SKYDEMON + 3
// user waypoints ready", or "GTN: SKYDEMON ready" without user
// waypoints, also while a file of them not SkyDemonConnect's is left
// alone.
//
// It never waits for a write going on: it is what the last write left,
// see snapshot, but "" once the plan, or the user waypoints it tells of,
// changed or are gone, e.g. as the pilot cleared the folder, until the route is
// saved again.
func (w *Writer) Ready() string {
	ready := w.ready.Load()
	if ready == nil || ready.text == "" || !stillThere(w.planPath(), ready.plan) ||
		ready.waypoints != nil && !stillThere(w.waypointsPath(), ready.waypoints) {
		return ""
	}

	return ready.text
}

// readiness is Ready's text and the files it tells of.
type readiness struct {
	text            string
	plan, waypoints fs.FileInfo
}

// writtenFile notes the file at path. On Windows SameFile looks up the
// file ID by path on first use, so ask now, before another file can take
// its place. An unknown file never counts as unchanged.
func writtenFile(path string) fs.FileInfo {
	info, err := os.Lstat(path)
	if err != nil || !fileio.IsFile(info.Mode()) || !os.SameFile(info, info) {
		return nil
	}

	return info
}

// stillThere reports whether path still holds the file noted, with the
// same size and modification time. The GTN's folders are shared.
func stillThere(path string, was fs.FileInfo) bool {
	now, err := os.Lstat(path)

	return err == nil && was != nil && now.Size() == was.Size() &&
		now.ModTime().Equal(was.ModTime()) && os.SameFile(was, now)
}

// SetFileRoute hands over the newest route, with named whether its names
// are all in that come soon: until they are, the user waypoints wait for
// them, at most maxNamesWait, see writeWaypoints. file are the routes of
// its file the GTN may get, one after the other, in the file's order, r
// among them, nil for r alone: the user waypoints are of them all, see
// FileWaypoints, each route with the names it had as last handed over,
// so that handing over the next one changes the file only by the names
// that came for it; one never handed over as it is in file, e.g. with
// the local names it has now.
func (w *Writer) SetFileRoute(r *route.Route, named bool, file []*route.Route) {
	w.mu.Lock()
	defer w.mu.Unlock()

	if w.route == nil || r.ID != w.route.ID || named {
		w.stopWait()
	}

	w.route, w.named = r, named
	w.setFile(r, file)
	w.write()
}

// SetAirports hands over the sim's airports, as they come once a session.
func (w *Writer) SetAirports(a []position.Airport) {
	w.mu.Lock()
	defer w.mu.Unlock()

	w.airports = a
	w.write()
}

// Close stops writing, and a retry pending.
func (w *Writer) Close() {
	w.mu.Lock()
	defer w.mu.Unlock()

	w.closed = true

	if w.retry != nil {
		w.retry.Stop()
		w.retry = nil
	}

	w.stopWait()
	w.snapshot()
}

// setFile sets file, of r, see SetFileRoute, with mu held: r as it is,
// each other route as last handed over, else as file has it, and handed
// of its routes alone.
func (w *Writer) setFile(r *route.Route, file []*route.Route) {
	if !slices.ContainsFunc(file, func(f *route.Route) bool { return f.ID == r.ID }) {
		file = []*route.Route{r}
	}

	handed := map[string]*route.Route{}
	w.file = make([]*route.Route, len(file))

	for i, f := range file {
		was, ok := w.handed[f.ID]

		switch {
		case f.ID == r.ID:
			f, ok = r, true
		case ok:
			f = was
		}

		w.file[i] = f
		if ok {
			handed[f.ID] = f
		}
	}

	w.handed = handed
}

// planPath is where the plan is.
func (w *Writer) planPath() string { return filepath.Join(w.dir, Name+".gfp") }

// snapshot notes what Ready tells now, with mu held.
func (w *Writer) snapshot() {
	w.ready.Store(new(w.readyLocked()))
}

// readyLocked is what Ready tells by now, with mu held.
func (w *Writer) readyLocked() readiness {
	if !w.holdsRoute() {
		return readiness{}
	}

	n := 0
	if w.waypointsSet {
		n = strings.Count(w.waypoints, waypointsNewline)
	}

	text := fmt.Sprintf("GTN: %s + %d user waypoints ready", Name, n)

	switch n {
	case 0:
		text = "GTN: " + Name + " ready"
	case 1:
		text = "GTN: " + Name + " + 1 user waypoint ready"
	}

	ready := readiness{text: text, plan: w.planFile}
	if n > 0 {
		if w.waypointsFile == nil {
			return readiness{}
		}

		ready.waypoints = w.waypointsFile
	}

	return ready
}

// holdsRoute reports whether the files hold the route, see Ready; with
// mu held: each route is written as it comes, and a failure leaves a
// retry pending.
func (w *Writer) holdsRoute() bool {
	return w.route != nil && !w.closed && w.retry == nil && w.namesWait == nil
}

// write writes the plan and then the user waypoints, each if it changed,
// and settles a failure once both are as they should be. Once the plan
// is, a fallback plan of a version before is removed, see
// removeOldFallback. The user waypoints are left as they are while the
// plan isn't, e.g. its folder is gone.
func (w *Writer) write() {
	defer w.snapshot()

	if w.route == nil || w.closed || !w.writePlan() {
		return
	}

	w.removeOldFallback()

	if w.writeWaypoints() {
		w.settled()
	}
}

// writePlan writes the plan if it changed, and reports whether the file
// holds it, or one kept instead, see below. Without the airports yet, the
// aerodromes are written by their positions, and again with their codes
// once the airports came.
func (w *Writer) writePlan() bool {
	whole := position.IsWholeWorld(w.airports)

	plan, idents := GFP(w.route, w.airports)
	if w.unchanged(plan, whole) {
		return true
	}

	path := w.planPath()

	// The plan the file holds may be this route's with more codes, e.g.
	// at the start before the airports came, or from a whole list while
	// these are a short one: kept, until a whole list came, also one that
	// gives the same plan as the short one. Only the user's own is kept:
	// another user of the PC may read the route from the route server
	// and write it with codes of their choosing, to replace it later.
	keep := !whole && moreCodes(path, w.route, len(idents))

	if keep && w.trusted != nil {
		ok, err := w.trusted(path)
		keep = err == nil && ok
	}

	if keep {
		w.written, w.kept, w.planFile = plan, true, writtenFile(path)
		w.log.Printf("route: %q for the GTN kept as %s, with more airport codes than known yet",
			w.route.Title(), Name)

		return true
	}

	err := replaceFile(path, []byte(plan), w.check)
	if err != nil {
		w.failedWrite(&w.failed, plan, "GTN flight plan", err)
		w.foreign(path)

		return false
	}

	w.written, w.kept, w.planFile = plan, false, writtenFile(path)

	w.log.Printf("route: %q for the GTN as %s, %s", w.route.Title(), Name, via(idents, w.route))

	return true
}

// via is how the plan of r names its points, of the airports idents, for
// the log, on one line: e.g. "with the airports EDDP, EDAZ; 2 points by
// ident (UMVEG, VP047); 3 by position", so that the pilot can tell which
// points the GTN shows as its own waypoints, VORs and NDBs, and which by
// the user waypoints at their positions. At most maxLoggedIdents idents
// are listed.
func via(idents []string, r *route.Route) string {
	var fixes []string

	for i := range r.Points {
		if id := simIdent(&r.Points[i]); id != "" {
			fixes = append(fixes, id)
		}
	}

	positions := len(r.Points) - len(idents) - len(fixes)

	if len(idents) == 0 && len(fixes) == 0 {
		return "by positions only"
	}

	text := "with no airports"
	if len(idents) > 0 {
		text = "with the airports " + strings.Join(idents, ", ")
	}

	if len(fixes) > 0 {
		text += "; " + byIdent(fixes)
	}

	if positions > 0 {
		text += fmt.Sprintf("; %d by position", positions)
	}

	return text
}

// byIdent is how many points the plan names by the idents of the sim's
// fixes, of fixes, for the log: e.g. "2 points by ident (UMVEG, VP047)",
// listing at most maxLoggedIdents.
func byIdent(fixes []string) string {
	listed := fixes[:min(len(fixes), maxLoggedIdents)]

	more := ""
	if len(fixes) > len(listed) {
		more = ", …"
	}

	points := "points"
	if len(fixes) == 1 {
		points = "point"
	}

	return fmt.Sprintf("%d %s by ident (%s%s)", len(fixes), points, strings.Join(listed, ", "),
		more)
}

// foreign notes a file at path, which couldn't be replaced, that another
// user of the PC made, see SetOwnerCheck, to be told once, and logs it.
func (w *Writer) foreign(path string) {
	if w.trusted == nil || w.warned {
		return
	}

	ok, err := w.trusted(path)
	if err != nil || ok {
		return
	}

	w.warned = true
	w.warnings = append(w.warnings, warning{text: fmt.Sprintf(foreignText, path)})
	w.log.Printf("route: GTN flight plan: %s belongs to another user of the PC", path)
}

// errRefused is a write refused as the folder isn't safe, see checkDir:
// by a copy run as administrator, or, below a link, by any.
var errRefused = errors.New("not written: the folder isn't safe")

// LinkedText is what NextWarning tells, once until a write works, of
// writes refused as a folder on the way is a link, see CheckFolder.
const LinkedText = "SkyDemonConnect doesn't write the GTN's flight plan: a folder in " +
	`%PROGRAMDATA%\TDS\GTNXi is a link, e.g. a junction, which another user of the PC ` +
	"may have made. Delete the link, as administrator."

// RefusedText is what NextWarning tells, once until a write works, of writes
// a copy run as administrator refuses as others may replace a folder, see
// CheckFolder.
const RefusedText = "Run as administrator, SkyDemonConnect doesn't write the GTN's flight " +
	"plan, as other users may replace its folder. Start SkyDemonConnect once yourself, or " +
	"remove other users' Modify and Full control on that folder (Properties → Security)."

// UncheckedText is what NextWarning tells, once until a write works, of
// writes refused as the check of the folder failed, e.g. as Windows
// wouldn't tell whether a folder is a link.
const UncheckedText = "SkyDemonConnect doesn't write the GTN's flight plan: it can't tell " +
	`whether the folders in %PROGRAMDATA%\TDS\GTNXi are safe to write to. The log says why.`

// refusedText is what NextWarning tells of the write refused with err.
func refusedText(err error) string {
	switch {
	case errors.Is(err, ErrLinked):
		return LinkedText
	case errors.Is(err, errNotTrusted):
		return RefusedText
	}

	return UncheckedText
}

// foreignText is what NextWarning tells of a file another user made, of the
// path.
const foreignText = "The GTN's flight plan %s belongs to another user of the PC, " +
	"so the GTN may load their route: delete it, as administrator, and " +
	"SkyDemonConnect writes it anew."

// FailingText is what NextWarning tells, once until a write works, of a
// write that failed again as it was tried again, of what failed, e.g.
// "GTN flight plan": but for one another user's file, or a copy run as
// administrator, keeps from working, which are told as such.
const FailingText = "Writing the %s keeps failing, so the GTN may not get the route: " +
	"SkyDemonConnect tries again, less often. See Open log in the tray menu."

// settled ends a failure: the files hold what they are to, written or
// kept. A retry pending is stopped, and the next failure is logged and
// tried again after retryAfter; a plan another user made is told again,
// and so is a write that keeps failing.
func (w *Writer) settled() {
	w.failed, w.failedWaypoints = "", ""
	w.retryIn.Reset()
	w.warned, w.refusedTold, w.failingTold = false, false, false

	if w.retry != nil {
		w.retry.Stop()
		w.retry = nil
	}
}

// unchanged reports whether plan is the one written, or kept instead of,
// and stays so: a plan kept for a short list of airports is written once
// a whole one came, and one whose file changed or is gone, e.g. as the pilot or a
// new GTN cleared the folder, as the route comes again.
func (w *Writer) unchanged(plan string, whole bool) bool {
	return plan == w.written && (!w.kept || !whole) && stillThere(w.planPath(), w.planFile)
}

// moreCodes reports whether the plan at path is r's with more than n
// airport codes: GFP's without airports, with a code of letters and
// digits before the position of some of r's aerodromes. Only a file of a
// plan's size is read, not a link: the folder is shared with the PC's
// other users. Read once, without waiting for a file another program has
// open, as the plan is written, see replaceFile: with the Writer locked.
// A plan not read is written anew, which, held still, is tried again
// later, see failedWrite.
func moreCodes(path string, r *route.Route, n int) bool {
	b, err := fileio.ReadRegularFileAtMostOnce(path, maxPlan)
	if err != nil {
		return false
	}

	plan, _ := GFP(r, nil)
	have, want := planPoints(string(b)), planPoints(plan)

	if len(have) != len(want) || len(want) != len(r.Points) {
		return false
	}

	codes := 0

	for i, point := range have {
		switch {
		case point == want[i]:
		case r.Points[i].Aerodrome && codeAt(point, want[i]):
			codes++
		default:
			return false
		}
	}

	return codes > n
}

// codeAt reports whether point, of a plan GFP writes, is the position
// pos with an airport's code before it.
func codeAt(point, pos string) bool {
	code, at, ok := strings.Cut(point, ",")

	return ok && at == pos && position.IsIdent(code)
}

// planPoints are the points of a plan GFP writes, each without its F:,
// nil for none or no plan.
func planPoints(plan string) []string {
	points, ok := strings.CutPrefix(plan, planStart)
	if !ok {
		return nil
	}

	return strings.Split(points, pointSep)
}

// failedWrite logs, once per data, that writing it, the file of what,
// failed, noting it in failed, also data "" that a file's removal did,
// and tries again later, less often each time it fails again.
func (w *Writer) failedWrite(failed *string, data, what string, err error) {
	if w.retry == nil {
		w.retries++
		n := w.retries
		in := w.retryIn.Next()
		w.retry = time.AfterFunc(in, func() { w.again(n) })
		w.retryAt = time.Now().Add(in)
	}

	switch refused := errors.Is(err, errRefused); {
	case refused && !w.refusedTold:
		w.refusedTold = true
		w.warnings = append(w.warnings, warning{text: refusedText(err)})
	case !refused && w.retrying && !w.warned && !w.failingTold:
		w.failingTold = true
		w.warnings = append(w.warnings,
			warning{text: fmt.Sprintf(FailingText, what), failing: true})
	}

	if key := what + "\x00" + data; key != *failed {
		*failed = key

		w.log.Printf("route: %s: %v; trying again in %v, then less often, "+
			"up to every %v", what, err, time.Until(w.retryAt).Round(time.Second), maxRetryAfter)
	}
}

// again is the retry n of a failed write; should it fail too, the next is
// due twice as late. One stopped, by settled or Close, after it fired but
// before it got the lock does nothing: there is no failure to retry, or a
// newer retry is pending, which it mustn't lose.
func (w *Writer) again(n uint64) {
	w.mu.Lock()
	defer w.mu.Unlock()

	if w.retry == nil || n != w.retries {
		return
	}

	w.retry = nil
	w.retrying = true
	w.write()
	w.retrying = false
}

// GFP is r as a Garmin flight plan, written as SkyDemon writes its own:
// every point as F:, an aerodrome found among airports as its code and
// position, a point that is the sim's waypoint, VOR or NDB as its ident
// and the fix's position, see simIdent, every other point as its
// position alone. Only a code of letters and digits is taken. idents
// are the airports found.
//
// A point by an ident is a waypoint of the GTN's own database, which it
// looks up by the ident, as Garmin's guideline for these files has it:
// the position is optional, but tells apart waypoints of the same ident.
// It is the sim's fix's, as the database has it, not SkyDemon's point,
// which may be up to 0.25 NM off it, see simfixes: rounded to a tenth of
// a minute, as all of GFP's are, a position published to a tenth comes
// out as published.
func GFP(r *route.Route, airports []position.Airport) (string, []string) {
	parts := make([]string, 0, len(r.Points))

	var idents []string

	for i := range r.Points {
		p := &r.Points[i]
		pos := gfpPosition(p.Lat, p.Lon)

		switch id := simIdent(p); {
		case id != "":
			pos = id + "," + gfpPosition(fixPosition(p))
		case p.Aerodrome:
			if a, ok := position.NearestAirport(airports, p.Lat, p.Lon, position.IsIdent); ok {
				pos = a.Ident + "," + pos
				idents = append(idents, a.Ident)
			}
		}

		parts = append(parts, "F:"+pos)
	}

	return "FPN/RI:" + strings.Join(parts, ":"), idents
}

// simIdent is the ident by which GFP names p, "" for a position: the
// ident of the sim's waypoint, VOR or NDB that p is, see
// route.Point.Fix, which the GTN's database has too, of 1 to 5
// capital letters and digits, as Garmin's guideline allows; also where
// p's name is another's, e.g. openAIP's MIKE 3 of the sim's VP047, as
// the route plugin loads the sim's fix for it. No name is the GTN's,
// e.g. openAIP's, a town's, one of the pilot's user waypoints or a kind
// numbered, e.g. VRP01: an ident not in its database fails the import.
// An aerodrome goes by its airport's code, see GFP.
func simIdent(p *route.Point) string {
	if p.Aerodrome || p.Fix == nil || !ident.Valid(p.Fix.Ident) {
		return ""
	}

	return p.Fix.Ident
}

// fixPosition is where the sim has the fix p is, see simIdent: p's own
// position without one.
func fixPosition(p *route.Point) (float64, float64) {
	if p.Fix == nil || !position.ValidLatLon(p.Fix.Lat, p.Fix.Lon) ||
		position.NullIsland(p.Fix.Lat, p.Fix.Lon) {
		return p.Lat, p.Lon
	}

	return p.Fix.Lat, p.Fix.Lon
}

// gfpPosition is a position as GFP writes it, e.g. N51254E012142.
func gfpPosition(lat, lon float64) string {
	return coord(lat, latDegWidth, "N", "S") + coord(lon, lonDegWidth, "E", "W")
}

// coord writes an angle as GFP does, degrees and minutes to a tenth
// without separators: 51.423985 is N51254, 12.236389 E012142.
func coord(v float64, degWidth int, pos, neg string) string {
	tenths, negative := tenthsOf(v)

	hemi := pos
	if negative {
		hemi = neg
	}

	deg, rest := tenths/tenthsPerDegree, tenths%tenthsPerDegree

	return fmt.Sprintf("%s%0*d%03d", hemi, degWidth, deg, rest)
}

// tenthsOf is an angle as GFP has it, in tenths of a minute, without its
// sign, and whether it is negative, see position.Units: what coord
// writes, and the user waypoints' positions are, see degreesOf.
func tenthsOf(v float64) (int64, bool) {
	// Midpoints round to even, as SkyDemon (.NET's Math.Round) does, of
	// the position as SkyDemon keeps it.
	v = math.RoundToEven(v*skyDemonDecimals) / skyDemonDecimals

	return position.Units(v, tenthsPerDegree, math.RoundToEven)
}

// replaceFile writes data to path with fileio.WriteOnce: a failed write is
// tried again later, see failedWrite, not while the Writer is locked. The FPL
// folder is under %PROGRAMDATA%, where other users of the PC can create
// files: a link planted under path's name is replaced, not followed, and
// the GTN never reads a half-written plan. check, unless nil, says first
// why the folder isn't safe to write to.
func replaceFile(path string, data []byte, check func(dir string) error) error {
	held, err := checkDir(filepath.Dir(path), check)
	if err != nil {
		return err
	}

	defer held.release()

	return held.writeFile(path, data)
}

// checked is the GTN's folder, checked, see checkDir: held, unless nil.
type checked struct {
	held *fileio.Held
}

// release lets the folder go, once written.
func (c checked) release() {
	if c.held != nil {
		c.held.Release()
	}
}

// writeFile writes data to path, in the folder checked, with
// fileio.WriteOnce, see replaceFile; held, through the folder held, see
// fileio.Hold.
func (c checked) writeFile(path string, data []byte) error {
	var err error
	if c.held != nil {
		err = c.held.WriteOnce(filepath.Base(path), data)
	} else {
		err = fileio.WriteOnce(path, data)
	}

	if err != nil {
		return fmt.Errorf("%s: %w", filepath.Base(path), err)
	}

	return nil
}

// checkDir returns why the GTN's folder dir isn't one to write to: it
// isn't a folder, or check, unless nil, says it isn't safe; nil if it is,
// with the folder checked, to release once written. With check, see
// CheckFolder, dir is held open first, see fileio.Hold, which refuses a
// link there, also one made since check last looked, e.g. of an empty
// folder by a user who may add files to it, and keeps it from being
// moved or swapped until release; check then looks with it held.
func checkDir(dir string, check func(dir string) error) (checked, error) {
	fi, err := os.Stat(dir)
	if err != nil {
		return checked{}, fmt.Errorf("GTN folder: %w", err)
	}

	if !fi.IsDir() {
		return checked{}, fmt.Errorf("GTN folder %s %w", dir, fileio.ErrNotDir)
	}

	if check == nil {
		return checked{}, nil
	}

	held, err := fileio.Hold(dir)
	if errors.Is(err, fileio.ErrNotDir) {
		// Hold refuses a link, e.g. FPL itself a junction.
		return checked{}, refusal(fmt.Errorf("%s %w: %w", dir, ErrLinked, err))
	}

	if err != nil {
		return checked{}, refusal(err)
	}

	err = check(dir)
	if err != nil {
		held.Release()

		return checked{}, refusal(err)
	}

	return checked{held: held}, nil
}

// refusal is err, of holding or checking the GTN's folder, as a write
// refused, see errRefused: a folder that can't be told safe isn't, as for
// the plugin's Community folder. One open in another program for a
// moment, see fileio.InUse, isn't: the next write asks again.
func refusal(err error) error {
	if fileio.InUse(err) {
		return fmt.Errorf("GTN folder: %w", err)
	}

	return fmt.Errorf("%w: %w", errRefused, err)
}
