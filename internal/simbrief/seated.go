package simbrief

import (
	"math"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// changedKg is by how much a load must differ to be changed: more than the
// two decimals SkyDemon saves.
const changedKg = 0.1

// Seated gives the plan the import wrote last into the file at path, as
// Planned does, of its payload alone, for Placed and Piloted to tell by who
// has a place in a route of the file that is still that flight: nil once the
// pilot loaded the route's aircraft otherwise, who then says where everybody
// is. ok is false where that isn't known: of another route, also an older
// plan, and of one an earlier version wrote.
func (w *Writer) Seated(
	path, recordPath string,
) func(r *flightplan.Route) (plan *Plan, ok bool) {
	entry := w.entryOf(path, recordPath)

	return func(r *flightplan.Route) (*Plan, bool) {
		if entry.Payload == nil || !joins(r, entry.Ends) || entry.older(r) {
			return nil, false
		}

		plan := &Plan{Payload: *entry.Payload}
		if r.Plane != nil && !plan.loaded(r) {
			return nil, true
		}

		return plan, true
	}
}

// loaded reports whether r has the people and the baggage Loads puts into its
// aircraft for p.
func (p *Plan) loaded(r *flightplan.Route) bool {
	mine, _ := Loads(p, r.Plane)
	now, planned := payloadBy(r.Loads), payloadBy(mine)

	for name, kg := range now {
		if math.Abs(kg-planned[name]) > changedKg {
			return false
		}

		delete(planned, name)
	}

	return len(planned) == 0
}

// payloadBy is what of loads is people and baggage, by the places' names.
func payloadBy(loads []route.Load) map[string]float64 {
	out := map[string]float64{}

	for _, l := range loads {
		if !l.Fuel && l.Amount > 0 {
			out[l.Name] += l.Amount
		}
	}

	return out
}
