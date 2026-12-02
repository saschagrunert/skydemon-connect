// Package gtn writes the route last saved in SkyDemon as a Garmin flight
// plan for the TDS GTNXi, which imports .gfp files from its FPL folder,
// and the names of its points as the GTN's user waypoints, which it
// imports from user.wpt in the folder above.
//
// SkyDemon saves positions only, so each of its aerodromes is looked up
// among the sim's airports by its position.
package gtn

import (
	"errors"
	"fmt"
	"log"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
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
	retryGrowth   = 2
	maxRetryAfter = 5 * time.Minute
	// wholeAirports is the least a whole world's list has: with fewer, a
	// plan with more codes is kept.
	wholeAirports = position.WholeWorld
	// maxPlan is far more than any plan: SkyDemon's routes are a few KiB.
	maxPlan = 64 << 10
)

var (
	errNotDir = errors.New("is not a folder")
	// errNotRegular is a file that is a link, or not a regular file, or
	// was swapped for another while it was opened: not read.
	errNotRegular = errors.New("not a regular file")
	// ErrLinked is why CheckFolder finds a folder unsafe: one on its path
	// is a link.
	ErrLinked = errors.New("is a link, e.g. a junction")
	// ErrNotTrusted is why CheckFolder finds a folder unsafe: one below
	// %PROGRAMDATA% belongs to an owner not trusted.
	ErrNotTrusted = errors.New("isn't owned by Administrators, SYSTEM or this user")
)

// CheckFolder returns why dir, the FPL folder below programData, see
// Folder, isn't safe for a copy run as administrator to write to, nil if
// it is. Other users of the PC can make folders in %PROGRAMDATA%: a
// junction there, followed with the administrators' rights, could lead
// the plan anywhere. So no folder on dir's path may be a link, a reparse
// point, as linked tells, and each below programData must belong to an
// owner that trusted tells is trusted, e.g. the administrators, SYSTEM
// or this user.
func CheckFolder(programData, dir string, linked, trusted func(path string) (bool, error)) error {
	top := filepath.Clean(programData)
	below := true

	for p := filepath.Clean(dir); ; p = filepath.Dir(p) {
		if strings.EqualFold(p, top) {
			below = false
		}

		link, err := linked(p)

		switch {
		case err != nil:
			return fmt.Errorf("link: %w", err)
		case link:
			return fmt.Errorf("%s %w", p, ErrLinked)
		}

		if below {
			ok, err := trusted(p)

			switch {
			case err != nil:
				return fmt.Errorf("owner of %s: %w", p, err)
			case !ok:
				return fmt.Errorf("%s %w", p, ErrNotTrusted)
			}
		}

		if filepath.Dir(p) == p {
			return nil
		}
	}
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

	mu       sync.Mutex
	route    *route.Route
	airports []position.Airport
	// written is the plan last written, "" before the first; kept is set
	// while it is the plan the file was kept instead of, which a whole
	// list of airports writes all the same.
	written string
	kept    bool
	// waypoints is the file of user waypoints last written, see
	// UserWaypoints, "" for none, and waypointsSet whether the file is as
	// it says, written or removed: not before the first write, nor while
	// one not SkyDemonConnect's is there.
	waypoints    string
	waypointsSet bool
	// waypointsKept is set while the file is one kept instead, see
	// writeWaypoints, which a whole list of airports writes all the same.
	waypointsKept bool
	// named is whether the route's names are all in, see SetNamedRoute;
	// namesWait, unless nil, writes the user waypoints without them once
	// maxNamesWait is over, and waitedOut is set once it was, until another
	// route or the names come. waits counts the waits set, so that one
	// stopped too late is told from the one pending.
	named     bool
	namesWait *time.Timer
	waitedOut bool
	waits     uint64
	// retry is the pending retry of a failed write, nil without one, due
	// at retryAt; the next is due retryIn after a failed one. retries
	// counts the retries set, so that one stopped too late is told from
	// the one pending. failed and failedWaypoints are the plan and the
	// file of user waypoints whose failure was logged, see failedWrite, to
	// log each once.
	retry           *time.Timer
	retryAt         time.Time
	retryIn         time.Duration
	retries         uint64
	failed          string
	failedWaypoints string
	// closed: no more writes, nor retries.
	closed bool
	// trusted, unless nil, reports whether a file is the user's,
	// Administrators' or SYSTEM's, see SetOwnerCheck; warnings are what to
	// tell, until Warning took them, warned that a plan the Writer
	// couldn't replace was told, until a write works, and
	// foreignWaypoints that a file of user waypoints not SkyDemonConnect's
	// was, until it is gone.
	trusted          func(path string) (bool, error)
	warnings         []string
	warned           bool
	foreignWaypoints bool
}

// NewChecked returns a Writer into dir that asks check, unless nil, before
// each write whether dir is safe to write to, e.g. CheckFolder's for a
// copy run as administrator: the folder may change while it runs. A
// folder found unsafe fails the write, which is logged and tried again,
// as any.
func NewChecked(dir string, check func(dir string) error, l *log.Logger) *Writer {
	return &Writer{log: l, dir: dir, check: check, retryIn: retryAfter}
}

// SetOwnerCheck makes the Writer tell, see Warning, of a file it couldn't
// replace that trusted says another user of the PC made: the GTN may load
// that user's route. The folder is shared with the PC's other users,
// who may put a file there before SkyDemonConnect does, which a copy not
// run as administrator then can't replace. A file of user waypoints such
// a user made is never SkyDemonConnect's, see UserWaypoints.
func (w *Writer) SetOwnerCheck(trusted func(path string) (bool, error)) {
	w.mu.Lock()
	defer w.mu.Unlock()

	w.trusted = trusted
}

// Warning returns, once, what to tell the pilot of the GTN's files, ""
// for nothing: a plan another user of the PC made, which can't be
// replaced, see SetOwnerCheck, or a file of user waypoints not
// SkyDemonConnect's, which is left alone. Each is returned on its own,
// the first first.
func (w *Writer) Warning() string {
	w.mu.Lock()
	defer w.mu.Unlock()

	if len(w.warnings) == 0 {
		return ""
	}

	text := w.warnings[0]
	w.warnings = w.warnings[1:]

	return text
}

// SetNamedRoute hands over the newest route, with named whether its names
// are all in that come soon: until they are, the user waypoints wait for
// them, at most maxNamesWait, see writeWaypoints.
func (w *Writer) SetNamedRoute(r *route.Route, named bool) {
	w.mu.Lock()
	defer w.mu.Unlock()

	if w.route == nil || r.ID != w.route.ID || named {
		w.stopWait()
	}

	w.route, w.named = r, named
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
}

// write writes the plan and then the user waypoints, each if it changed,
// and settles a failure once both are as they should be. The user
// waypoints are left as they are while the plan isn't, e.g. its folder
// is gone.
func (w *Writer) write() {
	if w.route == nil || w.closed {
		return
	}

	if w.writePlan() && w.writeWaypoints() {
		w.settled()
	}
}

// writePlan writes the plan if it changed, and reports whether the file
// holds it, or one kept instead, see below. Without the airports yet, the
// aerodromes are written by their positions, and again with their codes
// once the airports came.
func (w *Writer) writePlan() bool {
	whole := len(w.airports) >= wholeAirports

	plan, idents := GFP(w.route, w.airports)
	if w.unchanged(plan, whole) {
		return true
	}

	path := filepath.Join(w.dir, Name+".gfp")

	// The plan the file holds may be this route's with more codes, e.g.
	// at the start before the airports came, or from a whole list while
	// these are a short one: kept, until a whole list came, also one that
	// gives the same plan as the short one.
	if !whole && moreCodes(path, w.route, len(idents)) {
		w.written, w.kept = plan, true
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

	w.written, w.kept = plan, false

	via := "with the airports " + strings.Join(idents, ", ")
	if len(idents) == 0 {
		via = "by positions only"
	}

	w.log.Printf("route: %q for the GTN as %s, %s", w.route.Title(), Name, via)

	return true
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
	w.warnings = append(w.warnings, fmt.Sprintf(foreignText, path))
	w.log.Printf("route: GTN flight plan: %s belongs to another user of the PC", path)
}

// foreignText is what Warning tells of a file another user made, of the
// path.
const foreignText = "The GTN's flight plan %s belongs to another user of the PC, " +
	"so the GTN may load their route: delete it, as administrator, and " +
	"SkyDemonConnect writes it anew."

// settled ends a failure: the files hold what they are to, written or
// kept. A retry pending is stopped, and the next failure is logged and
// tried again after retryAfter; a plan another user made is told again.
func (w *Writer) settled() {
	w.failed, w.failedWaypoints, w.retryIn, w.warned = "", "", retryAfter, false

	if w.retry != nil {
		w.retry.Stop()
		w.retry = nil
	}
}

// unchanged reports whether plan is the one written, or kept instead of,
// and stays so: a plan kept for a short list of airports is written once
// a whole one came.
func (w *Writer) unchanged(plan string, whole bool) bool {
	return plan == w.written && (!w.kept || !whole)
}

// identRE finds an airport's code before its position in a GFP point.
var identRE = regexp.MustCompile(`F:[A-Z0-9]+,`)

// moreCodes reports whether the plan at path is r's with more than n
// airport codes. Only a file of a plan's size is read, not a link: the
// folder is shared with the PC's other users.
func moreCodes(path string, r *route.Route, n int) bool {
	b, err := readAtMost(path, maxPlan)
	if err != nil {
		return false
	}

	positions, _ := GFP(r, nil)
	codes := identRE.FindAllIndex(b, -1)

	return len(codes) > n && string(identRE.ReplaceAll(b, []byte("F:"))) == positions
}

// readAtMost reads the regular file at path, not a link, up to n bytes:
// errNotRegular for a link or another kind of file, also one swapped for
// a link between the checks, fileio.ErrTooBig for a larger one, and an
// error that fs.ErrNotExist matches for none.
func readAtMost(path string, n int64) ([]byte, error) {
	link, err := os.Lstat(path)
	if err != nil {
		return nil, fmt.Errorf("read: %w", err)
	}

	if !link.Mode().IsRegular() {
		return nil, errNotRegular
	}

	f, err := os.Open(path)
	if err != nil {
		return nil, fmt.Errorf("read: %w", err)
	}

	defer func() { _ = f.Close() }()

	opened, err := f.Stat()
	if err != nil {
		return nil, fmt.Errorf("read: %w", err)
	}

	if !os.SameFile(link, opened) {
		return nil, errNotRegular
	}

	b, err := fileio.ReadAtMost(f, n)
	if err != nil {
		return nil, fmt.Errorf("read %s: %w", filepath.Base(path), err)
	}

	return b, nil
}

// failedWrite logs, once per data, that writing it, the file of what,
// failed, noting it in failed, also data "" that a file's removal did,
// and tries again later, less often each time it fails again.
func (w *Writer) failedWrite(failed *string, data, what string, err error) {
	if w.retry == nil {
		w.retries++
		n := w.retries
		w.retry = time.AfterFunc(w.retryIn, func() { w.again(n) })
		w.retryAt = time.Now().Add(w.retryIn)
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
	w.retryIn = min(retryGrowth*w.retryIn, maxRetryAfter)
	w.write()
}

// GFP is r as a Garmin flight plan, written as SkyDemon writes its own:
// every point as F:, an aerodrome found among airports as its code and
// position, every other point as its position alone. Only a code of
// letters and digits is taken, as identRE finds. idents are the airports
// found.
func GFP(r *route.Route, airports []position.Airport) (string, []string) {
	parts := make([]string, 0, len(r.Points))

	var idents []string

	for _, p := range r.Points {
		pos := gfpPosition(p.Lat, p.Lon)

		if p.Aerodrome {
			if a, ok := position.NearestAirport(airports, p.Lat, p.Lon, position.IsIdent); ok {
				pos = a.Ident + "," + pos
				idents = append(idents, a.Ident)
			}
		}

		parts = append(parts, "F:"+pos)
	}

	return "FPN/RI:" + strings.Join(parts, ":"), idents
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
	err := checkDir(filepath.Dir(path), check)
	if err != nil {
		return err
	}

	return writeFile(path, data)
}

// writeFile writes data to path with fileio.WriteOnce, see replaceFile,
// in a folder checked already.
func writeFile(path string, data []byte) error {
	err := fileio.WriteOnce(path, data)
	if err != nil {
		return fmt.Errorf("%s: %w", filepath.Base(path), err)
	}

	return nil
}

// checkDir returns why the GTN's folder dir isn't one to write to: it
// isn't a folder, or check, unless nil, says it isn't safe; nil if it is.
func checkDir(dir string, check func(dir string) error) error {
	fi, err := os.Stat(dir)
	if err != nil {
		return fmt.Errorf("GTN folder: %w", err)
	}

	if !fi.IsDir() {
		return fmt.Errorf("GTN folder %s %w", dir, errNotDir)
	}

	if check != nil {
		err = check(dir)
		if err != nil {
			return fmt.Errorf("not written as administrator: %w", err)
		}
	}

	return nil
}
