package simbrief

import (
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
)

// Planned gives the SID and the STAR of the plan the import wrote last into
// the file at path, FileName, or that KeepChanges copied there, for a route
// of the file that is still that flight, as the record at recordPath, or
// this writer's last save, has the plan: one for IFR that starts and ends
// where the plan does, see near, also once the pilot changed it in SkyDemon,
// but isn't an older plan between the same places, see older. None for any
// other route, for a plan without, and for one an earlier version wrote. It
// waits for a Save that runs.
func (w *Writer) Planned(path, recordPath string) func(r *flightplan.Route) Procedures {
	entry := w.entryOf(path, recordPath)

	return func(r *flightplan.Route) Procedures {
		if entry.Procedures == nil || r.VFR || !joins(r, entry.Ends) || entry.older(r) {
			return Procedures{}
		}

		return *entry.Procedures
	}
}

// entryOf is the record's entry of the file at path, or that of this writer's
// last save, an empty one without. It waits for a Save that runs.
func (w *Writer) entryOf(path, recordPath string) recorded {
	w.mu.Lock()
	defer w.mu.Unlock()

	entry, _ := w.latest(readRecord(recordPath), path).entryOf(path)

	return entry
}

// older reports whether r, a route of e's file that joins its plan's ends,
// is one of before that plan, which SkyDemon saved over it, e.g. of the plan
// made before this one: by a point only that one had, and none of those only
// the plan has, so that the plan changed by the pilot isn't. Where the plan
// has none of its own, as it only leaves points out, r goes by all points
// only the one before had, and by none that neither had: the pilot may add
// some anew.
func (e *recorded) older(r *flightplan.Route) bool {
	return slices.ContainsFunc(e.formers(), func(f former) bool {
		flown := func(at string) bool { return passes(r, at) }
		planned := without(e.Before.Points, f.Points)
		own := without(f.Points, e.Before.Points)

		if len(planned) == 0 {
			return len(own) > 0 && len(without(own, positionsOf(r))) == 0 &&
				len(without(positionsOf(r), f.Points)) == 0
		}

		return !slices.ContainsFunc(planned, flown) && slices.ContainsFunc(own, flown)
	})
}

// plannedOf are p's SID and STAR for the record, nil without either.
func plannedOf(p *Plan) *Procedures {
	planned := p.Procedures
	if planned.SID == "" && planned.STAR == "" {
		return nil
	}

	return &planned
}
