package gtn

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// FallbackName is the fallback plan's name, written next to Name's for a
// plan that names points by the sim's fixes: should the GTN's own data
// lack one of their idents, it fails the whole import of Name, while the
// fallback, with those points by their positions only, imports.
const FallbackName = Name + "P"

// ourPlan is a plan as GFP writes it: what a fallback plan of ours is,
// see removeFallback.
var ourPlan = regexp.MustCompile(`^FPN/RI(?::F:(?:[A-Z0-9]+,)?[NS]\d{5}[EW]\d{6})+$`)

// fallbackOf is the fallback plan of plan, a plan of r's as GFP writes it
// or as one kept for its codes, see moreCodes: each point GFP names by
// the sim's fix it is, see simIdent, by its own position, as the plan
// had it before it named any by their idents, every other point as plan
// has it, e.g. an aerodrome by its airport's code. "" for a plan without
// such points, which needs none.
func fallbackOf(plan string, r *route.Route) string {
	points := planPoints(plan)
	if len(points) != len(r.Points) {
		return ""
	}

	fixes := false

	for i := range r.Points {
		if simIdent(&r.Points[i]) != "" {
			points[i], fixes = gfpPosition(r.Points[i].Lat, r.Points[i].Lon), true
		}
	}

	if !fixes {
		return ""
	}

	return planStart + strings.Join(points, pointSep)
}

// writeFallback writes the fallback plan of the plan the file holds, see
// fallbackOf, as FallbackName next to it, if it changed, or removes a
// fallback plan of ours for a plan that needs none, and reports whether
// the file is as it should be, or one not SkyDemonConnect's was left
// alone. Each is logged. A failure is logged and tried again, as the
// plan's, and a fallback of ours of the route before is removed, see
// dropStale; a file another user made that can't be replaced is told,
// see foreign.
func (w *Writer) writeFallback() bool {
	data := fallbackOf(w.held, w.route)
	if w.fallbackSet && data == w.fallback {
		return true
	}

	path := filepath.Join(w.dir, FallbackName+".gfp")

	if data == "" {
		return w.removeFallback(path)
	}

	err := replaceFile(path, []byte(data), w.check)
	if err != nil {
		w.fallbackSet = false
		w.failedWrite(&w.failedFallback, data, "GTN fallback plan", err)
		w.foreign(path)
		w.dropStale(path)

		return false
	}

	w.fallback, w.fallbackSet, w.staleTold = data, true, false
	w.log.Printf("route: %q for the GTN also as %s, with the sim's fixes by their positions, "+
		"should the GTN fail to import %s", w.route.Title(), FallbackName, Name)

	return true
}

// removeFallback removes the fallback plan at path, if it is ours, see
// removeOurs, for a plan that needs none, and reports whether it is
// gone, or one not SkyDemonConnect's was left alone, as logged, and told
// if another user made it, see foreign. A failure is logged and tried
// again.
func (w *Writer) removeFallback(path string) bool {
	err := w.removeOurs(path)

	switch {
	case err == nil:
		w.log.Printf("route: GTN fallback plan %s removed: %q goes by no sim's fix",
			path, w.route.Title())
	case errors.Is(err, fs.ErrNotExist):
	case errors.Is(err, errNotOurs):
		w.log.Printf("route: GTN fallback plan: %s isn't SkyDemonConnect's, left alone", path)
		w.foreign(path)
	default:
		w.failedWrite(&w.failedFallback, "", "GTN fallback plan", err)

		return false
	}

	w.fallback, w.fallbackSet, w.staleTold = "", true, false

	return true
}

// dropStale removes the fallback plan at path, which holds the route
// before, if any, as this route's couldn't be written, if it is ours, see
// removeOurs, and logs it: one that stays is told, once until a fallback
// is written or removed, so that the pilot doesn't import it.
func (w *Writer) dropStale(path string) {
	err := w.removeOurs(path)

	switch {
	case err == nil:
		w.log.Printf("route: GTN fallback plan %s of the route before removed, as %q's "+
			"couldn't be written", path, w.route.Title())
	case errors.Is(err, fs.ErrNotExist):
	case !w.staleTold:
		w.staleTold = true
		w.warnings = append(w.warnings, fmt.Sprintf(staleText, path))
		w.log.Printf("route: GTN fallback plan: %s holds a route before %q, and can't be "+
			"replaced or removed: %v", path, w.route.Title(), err)
	}
}

// staleText is what Warning tells of a fallback plan that holds a route
// before the newest, of the path.
const staleText = "The GTN's fallback plan %s holds an earlier route, as SkyDemonConnect " +
	"couldn't replace or delete it: don't import " + FallbackName + "."

// removeOurs removes the plan at path if it is ours, see ownPlan, else
// returns why not: an error fs.ErrNotExist matches for none, errNotOurs
// for one not SkyDemonConnect's. The folder is checked, see checkDir,
// only before a file is removed: it is read without following a link.
func (w *Writer) removeOurs(path string) error {
	err := w.ownPlan(path)
	if err != nil {
		return err
	}

	err = checkDir(filepath.Dir(path), w.check)
	if err != nil {
		return err
	}

	err = os.Remove(path)
	if err != nil {
		return fmt.Errorf("remove: %w", err)
	}

	return nil
}

// ownPlan returns nil if the plan at path is SkyDemonConnect's, or why it
// isn't one to remove: an error fs.ErrNotExist matches for none,
// errNotOurs for a link, another kind of file, one too large, one that
// isn't a plan as GFP writes it, or one another user of the PC made.
func (w *Writer) ownPlan(path string) error {
	b, err := readAtMost(path, maxPlan)

	switch {
	case errors.Is(err, errNotRegular) || errors.Is(err, fileio.ErrTooBig):
		return errNotOurs
	case err != nil:
		return err
	case !ourPlan.Match(b):
		return errNotOurs
	case w.trusted == nil:
		return nil
	}

	ok, err := w.trusted(path)

	switch {
	case err != nil:
		return fmt.Errorf("owner of %s: %w", path, err)
	case !ok:
		return errNotOurs
	}

	return nil
}
