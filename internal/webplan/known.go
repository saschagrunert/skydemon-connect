package webplan

import (
	"cmp"
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/userwaypoints"
)

const (
	// samePointM is how far a point of a route may be from one a name is
	// known of and be that point: 0.1 NM, less than pointWithinM. SkyDemon's
	// files of one route have it within a metre, but for the .gfp, whose
	// positions are rounded to a tenth of a minute, at most 0.07 NM. Two
	// fixes may well be less than half a mile apart, e.g. those of an older
	// plan, and a wrong name is worse than a number.
	samePointM float64 = position.MetersPerNM / 10
	// atPointM is how far apart two positions of one point are in files
	// that don't round them: what is told of it anew takes the place of what
	// was.
	atPointM = 10
	// maxKnown is the most names kept of points, and as many again of another
	// program's GPX, which may well have more than that and would push out
	// all others; maxOwn is the most of user waypoints: many routes of them,
	// and more than a pilot makes himself. The oldest go first.
	maxKnown = 500
	maxOwn   = 5000
)

// knownNames are the names of points told by files opened, now or on another
// day: the page keeps them as it keeps the aircraft, see Names. The nil and
// the zero one know none.
type knownNames struct {
	// Points are of files that SkyDemon exports, those its .gpx has no name of
	// among them, of another program's GPX and of SimBrief plans, those told
	// last at the end.
	Points []NamedPoint
	// Own are the pilot's user waypoints, in the same order.
	Own []userwaypoints.Waypoint
}

// len is how many points there is a name of.
func (k *knownNames) len() int {
	out := len(k.Own)

	for i := range k.Points {
		if !k.Points[i].nameless() {
			out++
		}
	}

	return out
}

// add notes a name, in the place of what was told of the same point before by
// SkyDemon's files, by another program's or by SimBrief plans, whichever it is
// of, but not where that says more of it, see says.
func (k *knownNames) add(point NamedPoint) {
	if !point.valid() {
		return
	}

	i := slices.IndexFunc(k.Points, func(old NamedPoint) bool {
		return old.From.whose() == point.From.whose() &&
			// Another program's GPX may have both of a point.
			(old.Kind == PointUserWaypoint) == (point.Kind == PointUserWaypoint) &&
			metresTo(&old, point.Lat, point.Lon) <= atPointM
	})
	if i >= 0 {
		point = merged(k.Points[i], point)
		k.Points = slices.Delete(k.Points, i, i+1)
	}

	k.Points = append(k.Points, point)

	count := 0
	alike := func(one NamedPoint) bool {
		return (one.From == NameOther) == (point.From == NameOther)
	}

	for i := range k.Points {
		if alike(k.Points[i]) {
			count++
		}
	}

	if count > maxKnown {
		i := slices.IndexFunc(k.Points, alike)
		k.Points = slices.Delete(k.Points, i, i+1)
	}
}

// merged is what to keep of a point that two files tell of, the newer one
// point.
func merged(old, point NamedPoint) NamedPoint {
	// The .gpx has the most of a point, but not its kind, nor always the code
	// of an airfield or a radio aid.
	old.identFrom(&point)
	point.identFrom(&old)

	if old.Ident == point.Ident {
		old.Kind = cmp.Or(old.Kind, point.Kind)
		if point.Kind == PointReportingPoint {
			old.Kind = point.Kind
		}

		if old.Kind == PointReportingPoint {
			// The .fpl says that these letters are no fix for IFR.
			old.Fix, point.Fix = false, false
		}

		point.Kind = old.Kind
	}

	if point.nameless() || !old.nameless() && old.says() > point.says() &&
		(old.Ident == "" || old.Ident == point.Ident) {
		return old
	}

	return point
}

// identFrom gives p, an airfield or a radio aid of which SkyDemon's .gpx has a
// name alone, the ident that the .fpl has of it, also where that was before p
// was read once more.
func (p *NamedPoint) identFrom(fpl *NamedPoint) {
	if p.From == NameGPX && p.Name != "" && p.Ident == "" && isPlace(fpl.Kind) &&
		(fpl.From == NameFPL || fpl.Name == p.Name) {
		p.Ident, p.Kind = fpl.Ident, fpl.Kind
	}
}

// addOwn notes user waypoints, each in the place of the one that was at its
// position.
func (k *knownNames) addOwn(own []userwaypoints.Waypoint) {
	type place struct{ Lat, Lon float64 }

	last := make(map[place]int, len(own))
	all := slices.Concat(k.Own, own)

	for i := range all {
		all[i].Lat, all[i].Lon = rounded(all[i].Lat), rounded(all[i].Lon)
		last[place{all[i].Lat, all[i].Lon}] = i
	}

	k.Own = nil

	for i := range all {
		all[i].Name = ident.Clean(all[i].Name)

		if last[place{all[i].Lat, all[i].Lon}] == i && all[i].Name+all[i].Identifier != "" {
			k.Own = append(k.Own, all[i])
		}
	}

	k.Own = k.Own[max(0, len(k.Own)-maxOwn):]
}

// addPlan notes the idents a SimBrief plan has for its fixes and radio aids,
// but not its words for positions.
func (k *knownNames) addPlan(plan *simbrief.Plan) {
	for i := range plan.Points {
		point := &plan.Points[i]

		id := identIn(point.Ident)
		if id == "" || route.IsType(point.Type, route.TypeAerodrome) {
			continue
		}

		kind := PointWaypoint
		if route.IsType(point.Type, route.TypeRadioAid) {
			kind = PointRadioAid
		}

		k.add(NamedPoint{
			Lat: rounded(point.Lat), Lon: rounded(point.Lon), Ident: id, Name: "",
			Kind: kind, From: NameSimBrief,
			// One with a digit is of an airfield's procedure, which SimBrief
			// may not find outside that, or a reporting point's number, which
			// it does, see fixAt.
			Fix: isFix(id) || kind == PointRadioAid,
		})
	}
}

// merge notes all that other knows.
func (k *knownNames) merge(other *knownNames) {
	for _, point := range other.Points {
		k.add(point)
	}

	k.addOwn(other.Own)
}

// whose is NameGPX for all of SkyDemon's files of a route, which tell of the
// same points: what another program or SimBrief says stands beside that, never
// in its place.
func (f NameFrom) whose() NameFrom {
	if f == NameFPL || f == NameGFP {
		return NameGPX
	}

	return f
}

// nameless reports whether p has only the position of a point: SkyDemon's .gpx
// has no name for it, so there is none to get.
func (p *NamedPoint) nameless() bool { return p.Ident+p.Name == "" }

// says is how much the file a name is of says of a point: of two files of
// SkyDemon's the .gpx has names, the .fpl only idents, and the .gfp not even
// what they are of.
func (p *NamedPoint) says() int {
	return slices.Index(nameSources(), p.From)
}

// valid reports whether p can be kept: with a position, and a name or an ident,
// unless it is of SkyDemon's .gpx, see nameless.
func (p *NamedPoint) valid() bool {
	return position.ValidLatLon(p.Lat, p.Lon) && p.says() >= 0 &&
		(!p.nameless() || p.From == NameGPX)
}

// metresTo is how far p is from the position, or more than samePointM where
// their latitudes tell that alone.
func metresTo(p *NamedPoint, lat, lon float64) float64 {
	if m := position.LatDistanceM(p.Lat, lat); m > samePointM {
		return m
	}

	return position.DistanceM(p.Lat, p.Lon, lat, lon)
}

// at is what is known of the point at the position, of those isIt takes, nil
// for nothing: the nearest, of those as near the one told last.
func (k *knownNames) at(lat, lon float64, isIt func(*NamedPoint) bool) *NamedPoint {
	var nearest *NamedPoint

	within := samePointM

	for i := range k.Points {
		one := &k.Points[i]
		if away := metresTo(one, lat, lon); away <= within && isIt(one) {
			nearest, within = one, away
		}
	}

	return nearest
}

// routesOver are the IDs of the open routes that go over a point of names,
// those of a file, between their ends: another route may well start at the same
// airfield. A direct one has only its ends, so names must have both. Also over
// one the file has no name of, and a SimBrief plan, which needs none.
func (p *Planner) routesOver(names *knownNames) []string {
	var out []string

	has := func(point flightplan.Point) bool {
		return userwaypoints.Name(names.Own, &point).Name != "" ||
			names.at(point.Lat, point.Lon, func(one *NamedPoint) bool {
				return p.fits(one, pointKind(&point))
			}) != nil
	}

	for _, f := range p.files {
		for _, r := range f.Routes {
			points := r.Route.Points
			last := len(points) - 1

			if slices.ContainsFunc(points[1:last], has) ||
				last == 1 && has(points[0]) && has(points[last]) {
				out = append(out, r.Head.ID)
			}
		}
	}

	return out
}

// nameSources are what a name kept may be of, SkyDemon's files of a route in
// the order of how much they say, see says.
func nameSources() []NameFrom {
	return []NameFrom{NameOther, NameGFP, NameFPL, NameGPX, NameSimBrief, NameOwn}
}

// names answers names.
func (p *Planner) names(None) (Names, error) {
	out := Names{Names: slices.Clone(p.known.Points)}

	for _, own := range p.known.Own {
		out.Names = append(out.Names, NamedPoint{
			Lat: own.Lat, Lon: own.Lon, Ident: own.Identifier, Name: own.Name,
			Kind: PointUserWaypoint, From: NameOwn, Fix: false,
		})
	}

	return out, nil
}

// remember answers remember.
func (p *Planner) remember(arg Names) (Listing, error) {
	known := &knownNames{Points: nil, Own: nil}

	var own []userwaypoints.Waypoint

	for _, point := range arg.Names {
		switch {
		case !point.valid():
			// Of a store that something else wrote into.
		case point.From == NameOwn:
			own = append(own, userwaypoints.Waypoint{
				Lat: point.Lat, Lon: point.Lon, Name: point.Name, Identifier: point.Ident,
			})
		default:
			known.add(point)
		}
	}

	known.addOwn(own)

	p.known = known
	p.regroup()

	return p.listing(), nil
}
