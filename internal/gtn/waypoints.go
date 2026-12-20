package gtn

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/pln"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// WaypointsName is the GTN's file of user waypoints, in the GTNXi folder,
// the FPL folder's parent: Waypoints → Import Waypoints on the GTN imports
// it, as the GTN read it when it started.
const WaypointsName = "user.wpt"

const (
	// marker starts the comment of each user waypoint SkyDemonConnect
	// writes, by which it tells its own file from one of the pilot's,
	// also after a restart: see ours.
	marker = "SDC"
	// maxComment is the longest comment the GTN imports, as Garmin's
	// guideline for these files has it, and as it was seen to: it fails a
	// line with a longer one, and may drop the lines after it. Names have
	// at most 6 characters, see ourLine: the GTN cuts longer ones to 6.
	maxComment = 25
	// maxWaypoints is how many user waypoints the GTN holds; the points
	// after are left out.
	maxWaypoints = 1000
	// maxWaypointLine is the longest line of ours: a name of 6, a comment
	// of maxComment, -90.0000000, -180.0000000, three commas and CRLF.
	maxWaypointLine = 6 + maxComment + 11 + 12 + 3 + 2
	// maxWaypointsFile is maxWaypoints lines of ours at most: a larger
	// file isn't ours.
	maxWaypointsFile = maxWaypoints * maxWaypointLine
	// degreeDecimals are the decimals of the user waypoints' positions,
	// as the GTN imports them: a tenth of a minute, GFP's, to within
	// 0.00000005°, so that a position is GFP's exactly, see degreesOf.
	degreeDecimals = 7
	// waypointsNewline ends each line, as the GTN's files are Windows'.
	waypointsNewline = "\r\n"
	// maxNamesWait is how long the user waypoints wait for their points'
	// names, see SetFileRoute, before they are written without those
	// that didn't come, e.g. VRP01: the GTN imports the file it read as
	// it started, and keeps a name it imported at a position. Fetching a
	// country's names from openAIP or GeoNames takes some seconds.
	maxNamesWait = time.Minute
)

// errNotOurs is a file of user waypoints not SkyDemonConnect's.
var errNotOurs = errors.New("not SkyDemonConnect's")

// ourLine is a line of a file of user waypoints that FileWaypoints
// writes, as the GTN was seen to import them: a name of 1 to 6 of A-Z and
// 0-9, a comment of marker and words of A-Z, 0-9 and /, and the position
// in degrees on the globe, see degreesOf; the comment's length is checked
// apart, see safeLine. Files written with shorter comments, of at most
// 16 characters without /, are lines of it too.
var ourLine = regexp.MustCompile(`^[A-Z0-9]{1,6},(` + marker + `(?: [A-Z0-9/]+)*),` +
	`-?(?:[1-8]?[0-9]\.[0-9]{7}|90\.0000000),` +
	`-?(?:(?:1[0-7][0-9]|[1-9]?[0-9])\.[0-9]{7}|180\.0000000)$`)

// safeLine reports whether line is one of FileWaypoints', ourLine with a
// comment of at most maxComment characters: one the GTN imports. It
// fails the import of another, and may drop the lines after it.
func safeLine(line string) bool {
	m := ourLine.FindStringSubmatch(line)

	return len(m) == 2 && len(m[1]) <= maxComment
}

// FileWaypoints is the GTN's file of user waypoints of the points of
// every route of routes that GFP writes as positions, of airports, so
// that the GTN shows each by its name rather than one of its own, e.g.
// USR000: "" for routes without. routes are those of a file the GTN may
// get one after the other, in the file's order: the GTN reads the file
// only as it starts, so that it holds the points of the routes after a
// landing too.
//
// A point GFP names by the sim's fix it is, see simIdent, whoever's its
// name, is the GTN's own waypoint, and has none; nor has a point of
// another route at its position, as GFP writes it: a route not handed
// out yet lacks the sim's fixes, see Writer.SetFileRoute, and would put a
// user waypoint on the GTN's own. A point of the same route there without
// the fix, one the sim's names didn't take, e.g. of another kind, is
// written as a position, and has one.
// An aerodrome is one only once airports is a whole world's list: before,
// it may be an airport of the sim's that the list lacks, which the GTN
// would keep a user waypoint on, and which the plan gets the code of once
// the whole list came.
// A line is Name,Comment,Latitude,Longitude, in degrees, as the TDS
// manual has it, ending in CRLF.
//
// The names are those MSFS's flight plans give, see pln.Waypoints, as
// the G1000 does its user waypoints: the ident of the point's name, e.g.
// TEST1 for "Test 1", else its kind numbered, e.g. VRP01, unique, of 1 to
// 5 of A-Z and 0-9. The comment is marker and the name in full, in
// capitals A-Z, digits, spaces and /, cut to maxComment. The position is
// GFP's, rounded to a tenth of a minute: the GTN names a plan's point by
// the user waypoint at it, or by one it holds already within some half
// a nautical mile. Points at the same position as GFP writes it share
// the first one's line, also across routes, and the names of the lines
// are unique: the first route's are as pln.Waypoints gives them, and a
// later route's name of a line before gets another, see
// pln.WaypointsBesides, as the GTN tells a plan's points by their
// positions. A route pln.Waypoints can't name, e.g. of one point, has
// none. Each line is checked to be safeLine, and left out if it isn't,
// e.g. of a position off the globe. At most maxWaypoints of them.
func FileWaypoints(routes []*route.Route, airports []position.Airport) string {
	whole := position.IsWholeWorld(airports)

	var (
		b     strings.Builder
		taken []string
	)

	seen, fixes := map[string]bool{}, fixesOf(routes)

	for n, r := range routes {
		wps, err := pln.WaypointsBesides(r, airports, taken)
		if err != nil {
			continue
		}

		for i, point := range wps {
			pos := gfpPosition(point.Lat, point.Lon)
			if seen[pos] || len(seen) == maxWaypoints ||
				slices.ContainsFunc(fixes[pos], func(of int) bool { return of != n }) {
				continue
			}

			line := lineOf(point, &r.Points[i], whole)
			if line == "" {
				continue
			}

			seen[pos], taken = true, append(taken, point.ID)

			b.WriteString(line + waypointsNewline)
		}
	}

	return b.String()
}

// fixesOf are the routes, by their index in routes, of a point that GFP
// names by the sim's fix it is, see simIdent, by its position as GFP
// writes it.
func fixesOf(routes []*route.Route) map[string][]int {
	fixes := map[string][]int{}

	for n, r := range routes {
		for i := range r.Points {
			if p := &r.Points[i]; simIdent(p) != "" {
				pos := gfpPosition(p.Lat, p.Lon)
				fixes[pos] = append(fixes[pos], n)
			}
		}
	}

	return fixes
}

// lineOf is the line of point, p's, in the file of user waypoints, with
// whole whether the sim's airports are a whole world's list, see
// FileWaypoints; "" for none: an airport, an aerodrome before a whole
// list, the sim's fix, or a line that isn't safeLine.
func lineOf(point pln.Waypoint, p *route.Point, whole bool) string {
	if point.Airport || point.Aerodrome && !whole || simIdent(p) != "" {
		return ""
	}

	line := point.ID + "," + commentOf(point) + "," + degreesOf(point.Lat) + "," +
		degreesOf(point.Lon)
	if !safeLine(line) {
		return ""
	}

	return line
}

// commentOf is the comment of wp's user waypoint: marker and its name in
// full, else its ID, as ident.Plain has it, of at most maxComment
// characters.
func commentOf(wp pln.Waypoint) string {
	name := wp.Name
	if ident.Plain(name, maxComment) == "" {
		name = wp.ID
	}

	return ident.Plain(marker+" "+name, maxComment)
}

// degreesOf is v as GFP writes it, see tenthsOf, in degrees with
// degreeDecimals, e.g. 46.2400000 for N46144: read back and written as
// GFP, it is the same.
func degreesOf(v float64) string {
	tenths, negative := tenthsOf(v)

	deg := float64(tenths) / tenthsPerDegree
	if negative {
		deg = -deg
	}

	return strconv.FormatFloat(deg, 'f', degreeDecimals, 64)
}

// ours reports whether b is a file of user waypoints that FileWaypoints
// wrote: lines of its, see safeLine, each ending in CRLF, at least one;
// or one that holds nothing, blank, e.g. made empty by the pilot or
// another program, which has no waypoints to lose.
func ours(b []byte) bool {
	if strings.TrimSpace(string(b)) == "" {
		return true
	}

	text, ok := strings.CutSuffix(string(b), waypointsNewline)
	if !ok {
		return false
	}

	for line := range strings.SplitSeq(text, waypointsNewline) {
		if !safeLine(line) {
			return false
		}
	}

	return true
}

// waypointsPath is where the user waypoints are.
func (w *Writer) waypointsPath() string {
	return filepath.Join(filepath.Dir(w.dir), WaypointsName)
}

// writeWaypoints writes the user waypoints of the route's file, see
// FileWaypoints, into the folder above the plan's, if they changed or the
// file is gone, see unchangedWaypoints, or removes the file for routes
// without, and reports whether the file is as it should be, or one not
// SkyDemonConnect's was left alone. Without a whole list of airports, a
// file of ours that holds them, and more at the routes' aerodromes only,
// is kept, see keeps, until a whole list came, also one that gives the
// same. Each is logged. A failure is logged and tried again, as the
// plan's.
func (w *Writer) writeWaypoints() bool {
	whole := position.IsWholeWorld(w.airports)

	path := w.waypointsPath()

	data := FileWaypoints(w.file, w.airports)
	if w.unchangedWaypoints(path, data, whole) {
		return true
	}

	// Waiting is no failure: nothing to try again.
	if data != "" && !w.named && !w.waitedOut {
		w.waitForNames()

		return true
	}

	kept, err := w.placeWaypoints(path, data, whole)

	switch {
	case errors.Is(err, errNotOurs):
		w.waypointsSet = false
		w.foreignFile(path, data != "")

		return true
	case err != nil:
		w.failedWrite(&w.failedWaypoints, data, "GTN user waypoints", err)

		return false
	}

	w.waypoints, w.waypointsSet, w.foreignWaypoints = data, true, false
	w.waypointsKept = kept != ""
	w.waypointsFile = writtenFile(path)
	w.logWaypoints(path, data, kept)

	return true
}

// unchangedWaypoints reports whether the file of user waypoints at path
// holds data, or is kept instead, and stays so, as unchanged does of the
// plan.
func (w *Writer) unchangedWaypoints(path, data string, whole bool) bool {
	return w.waypointsSet && data == w.waypoints && (!w.waypointsKept || !whole) &&
		(data == "" && !w.waypointsKept || stillThere(path, w.waypointsFile))
}

// logWaypoints logs the file of user waypoints at path: data written, or
// kept, unless "", see placeWaypoints.
func (w *Writer) logWaypoints(path, data, kept string) {
	switch {
	case kept != "":
		w.log.Printf("route: GTN user waypoints: %d for %s kept as %s, with aerodromes "+
			"the airports known yet can't tell", strings.Count(kept, waypointsNewline),
			w.routes(), path)
	case data == "":
		w.log.Printf("route: GTN user waypoints: none for %s", w.routes())
	case w.named:
		w.log.Printf("route: GTN user waypoints: %d for %s as %s",
			strings.Count(data, waypointsNewline), w.routes(), path)
	default:
		w.log.Printf("route: GTN user waypoints: %d for %s as %s, without the names that "+
			"didn't come within %v", strings.Count(data, waypointsNewline), w.routes(),
			path, maxNamesWait)
	}
}

// routes names the routes the user waypoints are of, for the log: the
// route's title, in quotes, and how many others of its file there are.
func (w *Writer) routes() string {
	switch n := len(w.file) - 1; n {
	case 0:
		return strconv.Quote(w.route.Title())
	case 1:
		return strconv.Quote(w.route.Title()) + " and the other route of its file"
	default:
		return fmt.Sprintf("%q and the %d other routes of its file", w.route.Title(), n)
	}
}

// waitForNames has the user waypoints written once maxNamesWait is over,
// unless the route's names come before, and logs it, once a route.
func (w *Writer) waitForNames() {
	if w.namesWait != nil {
		return
	}

	w.waits++
	n := w.waits
	w.namesWait = time.AfterFunc(maxNamesWait, func() { w.waited(n) })
	w.log.Printf("route: GTN user waypoints for %q wait for the points' names, at most %v",
		w.route.Title(), maxNamesWait)
}

// waited writes the user waypoints without the names that didn't come,
// as the wait n is over, unless it was stopped meanwhile, see stopWait,
// also too late to keep it from firing, e.g. by Close.
func (w *Writer) waited(n uint64) {
	w.mu.Lock()
	defer w.mu.Unlock()

	if w.namesWait == nil || n != w.waits {
		return
	}

	w.namesWait, w.waitedOut = nil, true
	w.write()
}

// stopWait ends a wait for the names, see waitForNames, as another route
// or the names came.
func (w *Writer) stopWait() {
	if w.namesWait != nil {
		w.namesWait.Stop()
		w.namesWait = nil
	}

	w.waitedOut = false
}

// placeWaypoints writes data to path, or removes the file at path for
// "", unless a file there isn't SkyDemonConnect's, one ours takes, see
// own: errNotOurs then, for a file the pilot may keep their own user
// waypoints in. Without a whole list of airports, as whole says, a file
// of ours that keeps data, see keeps, is kept, and returned. Nothing is
// done in a folder that isn't safe, see checkDir.
func (w *Writer) placeWaypoints(path, data string, whole bool) (string, error) {
	held, err := checkDir(filepath.Dir(path), w.check)
	if err != nil {
		return "", err
	}

	defer held.release()

	b, err := w.own(path, maxWaypointsFile, ours)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return "", err
	}

	// Without a file, data "" keeps none, and there is none to remove.
	if !whole && keeps(string(b), data, w.file) {
		return string(b), nil
	}

	if data != "" {
		return "", held.writeFile(path, []byte(data))
	}

	// None there is none to remove.
	err = os.Remove(path)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return "", fmt.Errorf("remove: %w", err)
	}

	return "", nil
}

// keeps reports whether file, a file of user waypoints of ours, holds
// data's points, routes', and more at their aerodromes only: as a whole list of
// airports wrote it, while a short one leaves the aerodromes out, see
// FileWaypoints. The points are told by their comments and positions,
// not by their names: the whole list's are kept, which the plan's codes
// gave, while a short one may name an aerodrome as a point, which takes
// the name of a later point, e.g. KRANI, which is then KRAN2.
func keeps(file, data string, routes []*route.Route) bool {
	aerodromes := map[string]bool{}

	for _, r := range routes {
		for _, p := range r.Points {
			if p.Aerodrome {
				aerodromes[gfpPosition(p.Lat, p.Lon)] = true
			}
		}
	}

	want, have := pointsOf(data), pointsOf(file)

	for point := range want {
		if !have[point] {
			return false
		}
	}

	for point := range have {
		if !want[point] && !aerodromes[positionOf(point)] {
			return false
		}
	}

	return true
}

// pointsOf is the set of the points of a file of user waypoints of ours:
// each line without its name, its comment and position. A line without
// them, e.g. of a blank file, which ours takes, holds no point.
func pointsOf(file string) map[string]bool {
	points := map[string]bool{}

	for line := range strings.SplitSeq(strings.TrimSuffix(file, waypointsNewline),
		waypointsNewline) {
		_, point, _ := strings.Cut(line, ",")
		if strings.Count(point, ",") >= pointCommas {
			points[point] = true
		}
	}

	return points
}

// pointCommas is the commas of a point of pointsOf: its comment, latitude
// and longitude.
const pointCommas = 2

// positionOf is the GFP position of a point of pointsOf.
func positionOf(point string) string {
	f := strings.Split(point, ",")
	if len(f) <= pointCommas {
		return ""
	}

	lat, _ := strconv.ParseFloat(f[1], 64)
	lon, _ := strconv.ParseFloat(f[2], 64)

	return gfpPosition(lat, lon)
}

// own is the file at path, of up to maxSize bytes, if it is
// SkyDemonConnect's, as match tells by what it holds, or why it isn't one
// to replace or remove: errNotOurs for a link, another kind of file, one
// too large, one match doesn't take, or one another user of the PC made;
// an error fs.ErrNotExist matches for none. It is read once, without
// waiting for a file another program has open, as the file is written,
// see replaceFile: with the Writer locked, and a read that fails is
// tried again later, as a write is.
func (w *Writer) own(path string, maxSize int64, match func([]byte) bool) ([]byte, error) {
	b, err := fileio.ReadRegularFileAtMostOnce(path, maxSize)

	switch {
	case errors.Is(err, fileio.ErrNotRegular) || errors.Is(err, fileio.ErrTooBig):
		return nil, errNotOurs
	case err != nil:
		return nil, fmt.Errorf("read: %w", err)
	case !match(b):
		return nil, errNotOurs
	case w.trusted == nil:
		return b, nil
	}

	ok, err := w.trusted(path)

	switch {
	case err != nil:
		return nil, fmt.Errorf("owner of %s: %w", path, err)
	case !ok:
		return nil, errNotOurs
	}

	return b, nil
}

// foreignFile notes a file of user waypoints at path not SkyDemonConnect's,
// which it leaves alone: told and logged once, until it is gone, when
// there are names to give, as named says.
func (w *Writer) foreignFile(path string, named bool) {
	if !named || w.foreignWaypoints {
		return
	}

	w.foreignWaypoints = true
	w.warnings = append(w.warnings, warning{text: fmt.Sprintf(foreignWaypointsText, path)})
	w.log.Printf("route: GTN user waypoints: %s isn't SkyDemonConnect's, left alone: "+
		"the GTN names the route's points as its own, e.g. USR000", path)
}

// foreignWaypointsText is what NextWarning tells of a file of user waypoints
// not SkyDemonConnect's, of the path: also one of another Windows user's
// copy.
const foreignWaypointsText = "%s isn't one SkyDemonConnect wrote for you, e.g. your own " +
	"user waypoints, so the GTN names the route's points USRnnn. Move it " +
	"elsewhere and restart MSFS: the GTN reads it as it starts."
