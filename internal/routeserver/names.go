package routeserver

import (
	"context"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// naming is the naming of the routes by one namer: toName holds the
// newest route read for it to name, named the names that came last, for
// the route of its ID, and naming the ID of the route being named, ""
// for none. handed counts the routes handed to toName, the last of which
// naming is: a naming that ends clears naming only if it was that one,
// not one before it of the same route, handed again since.
type naming struct {
	namer  route.Namer
	toName chan toName
	named  namedRoute
	naming string
	handed int
}

// toName is a route handed to a naming, the nth, see naming.handed.
type toName struct {
	route *loaded
	nth   int
}

// namedRoute is the names of a route's points, by the route's ID,
// whether they are all it gets: not after an error, e.g. offline, and
// whether the namer answered, with all or not: not for the names it kept,
// see withKept.
type namedRoute struct {
	id       string
	names    []route.Name
	done     bool
	answered bool
}

// LocalNamer names routes' points from what is on this PC only, see
// Config.Locals: Local is a name for each of points, empty for one it has
// none for, at once, e.g. towns from a file. One whose names change apart
// from the route, e.g. with its files, is a stater too: a change of its
// State reads the route again, as a change to its aircraft does.
type LocalNamer interface {
	Local(points []route.Point) []route.Name
}

// stater is a LocalNamer that tells what it names by, e.g. its files'
// sizes and times, see LocalNamer.
type stater interface {
	State() string
}

// localLogger is a LocalNamer that logs its names of the route served
// apart from naming, see nameLocked: Local names every route of a file,
// and logs none, so that the other routes' names aren't logged as the
// served one's.
type localLogger interface {
	LogNames(points []route.Point)
}

// logLocalNamesLocked has the local namers log their names of the route
// read, see localLogger; with mu held.
func (s *Server) logLocalNamesLocked() {
	for _, local := range s.locals {
		if l, ok := local.(localLogger); ok {
			l.LogNames(s.src.route.Points)
		}
	}
}

// localNames are the local namers' names of points, each point's of the
// first that names it; without mu held, see readRoutes.
func (s *Server) localNames(points []route.Point) []route.Name {
	names := make([]route.Name, len(points))

	for _, local := range s.locals {
		for i, name := range local.Local(points) {
			if i < len(names) && names[i].Name == "" {
				names[i] = name
			}
		}
	}

	return names
}

// localNow is the state of what the routes of the file at path are named
// by: their points by the local namers, see stater, those of the import's
// file by the sim's airports too, see nameByEnds; without mu held, see
// lookNow.
func (s *Server) localNow(path string) string {
	var b strings.Builder

	for _, local := range s.locals {
		if st, ok := local.(stater); ok {
			b.WriteString(st.State())
		}

		b.WriteByte(0)
	}

	if simbrief.Imported(path) {
		b.WriteString(strconv.Itoa(len(s.knownAirports())))
	}

	return b.String()
}

// NameRoutes names the points of the newest route with Config's Namers
// each time another is read, until ctx is done; without one it returns: a
// new route is served with the names the namers have kept, if any, and
// each namer's go with it once they came, apart from the others', so that
// one namer's slow fetch holds up no other's names. The route is served
// meanwhile without them, and its ID stays the same with them, so that
// the avionics don't take it for a new one. Only the newest route is
// named: a newer one stops a namer's naming of the one before, which lets
// the fetch it is making finish, as the newer one likely needs it too,
// and drops its names. Names that didn't all come, e.g. offline, are
// asked for again after the wait the namer says.
func (s *Server) NameRoutes(ctx context.Context) {
	var wg sync.WaitGroup
	defer wg.Wait()

	for _, n := range s.namings {
		wg.Go(func() { s.nameRoutes(ctx, n) })
	}
}

// nameRoutes is NameRoutes of one namer's naming.
func (s *Server) nameRoutes(ctx context.Context, n *naming) {
	var wg sync.WaitGroup
	defer wg.Wait()

	stop := context.CancelFunc(func() {})

	for {
		select {
		case <-ctx.Done():
			stop()

			return
		case next := <-n.toName:
			stop()
			wg.Wait()

			// Stopping meanwhile.
			if ctx.Err() != nil {
				return
			}

			one, cancel := context.WithCancel(ctx)
			stop = cancel

			wg.Go(func() { s.name(ctx, one, n, next) })
		}
	}
}

// name names the points of next's route with n's namer, again after the
// wait it says, until it named all it can, ctx is done, e.g. for a newer
// route, or it isn't the route read any more. The namer's requests run
// until app, NameRoutes', is done: a fetch in flight, e.g. of a large
// country's items, ends and is kept for the newer route too, rather
// than thrown away and made again, but no other starts.
func (s *Server) name(app, ctx context.Context, n *naming, next toName) {
	r := next.route

	defer s.doneNaming(n, next.nth)

	for {
		names, wait := n.namer.Names(app, ctx, r.Points)
		// A newer route's naming, or the end: these names don't count.
		if ctx.Err() != nil {
			return
		}

		if !s.setNames(n, r.ID, names, wait <= 0) || wait <= 0 {
			return
		}

		t := time.NewTimer(wait)

		select {
		case <-ctx.Done():
			t.Stop()

			return
		case <-t.C:
		}
	}
}

// doneNaming notes that n no longer names the route handed to it nth,
// if no other was handed since.
func (s *Server) doneNaming(n *naming, nth int) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if n.handed == nth {
		n.naming = ""
	}
}

// withKept is route with the names the namers have kept for it, of the
// Keepers that have none for it yet, so that its first answer has them: the
// namers read them from the disk without mu held, which the other
// requests wait for.
func (s *Server) withKept(r *loaded) *loaded {
	s.mu.Lock()

	var (
		unnamed []*naming
		keepers []route.Keeper
	)

	for _, n := range s.namings {
		if keeper, ok := n.namer.(route.Keeper); ok && n.named.id != r.ID {
			unnamed, keepers = append(unnamed, n), append(keepers, keeper)
		}
	}

	s.mu.Unlock()

	if len(unnamed) == 0 {
		return r
	}

	kept := make([][]route.Name, len(keepers))
	for i, keeper := range keepers {
		kept[i] = keeper.Kept(r.Points)
	}

	return s.applyKept(r, unnamed, kept)
}

// applyKept merges the names read by withKept with any that arrived
// during the lookup.
func (s *Server) applyKept(r *loaded, unnamed []*naming, kept [][]route.Name) *loaded {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.src.route == nil || s.src.route.ID != r.ID {
		return r
	}

	for i, n := range unnamed {
		// Others may have come meanwhile, from NameRoutes.
		if n.named.id != r.ID {
			n.named = namedRoute{id: r.ID, names: kept[i], done: false, answered: false}
		}
	}

	// A save during the lookup can keep the same route ID while changing
	// the form's loads or departure time. Keep the requested snapshot.
	names := s.namesLocked(r.ID)
	named := withNames(r, names)

	if s.src.route == r {
		s.src.route = named
	} else {
		s.src.route = withNames(s.src.route, names)
	}

	return named
}

// withKeptOf is r, a route of the file read, with the names the namers
// have kept for it, for a form of it, see formRoute: withKept's for the
// route served, else peeked's, e.g. to plan the file's second flight
// before the first.
func (s *Server) withKeptOf(r *loaded) *loaded {
	s.mu.Lock()
	served := s.src.route != nil && s.src.route.ID == r.ID
	s.mu.Unlock()

	if served {
		return s.withKept(r)
	}

	return s.peeked(r)
}

// peeked is r, a route of the file read that isn't served, with the names
// peek has for its points. The namers name only the route served, see
// NameRoutes: another gets the names kept, as the route served does at
// first, but without what a Keeper does for a route about to be served,
// e.g. letting go of the other countries' items or logging the names. r
// is a copy then, nor kept: the route served stays as it was. Without mu
// held, see peek.
func (s *Server) peeked(r *loaded) *loaded {
	names := s.peek(r.Points)
	if names == nil {
		return r
	}

	return withNames(r, names)
}

// peek is the names the Peekers give points, each point's of the first
// that names it, as namesLocked has them, nil without a Peeker. Without mu
// held, as the Peekers may read their files.
func (s *Server) peek(points []route.Point) []route.Name {
	var kept [][]route.Name

	for _, n := range s.namings {
		if peeker, ok := n.namer.(route.Peeker); ok {
			kept = append(kept, peeker.Peek(points))
		}
	}

	return firstNames(kept)
}

// namedLocked reports whether every namer answered for the route of ID
// id, with all its names or not, e.g. offline: the names that come soon
// came. True without namers; with mu held.
func (s *Server) namedLocked(id string) bool {
	for _, n := range s.namings {
		if n.named.id != id || !n.named.answered {
			return false
		}
	}

	return true
}

// namesLocked are the names of the route of ID id, of the namers that
// named it, each point's of the first that names it; with mu held.
func (s *Server) namesLocked(id string) []route.Name {
	var lists [][]route.Name

	for _, n := range s.namings {
		if n.named.id == id {
			lists = append(lists, n.named.names)
		}
	}

	return firstNames(lists)
}

// firstNames are the names of a route's points of lists, the namers',
// each point's of the first list that names it, see namesLocked, with
// the sim's fix and the first code of any list: e.g. a reporting point
// openAIP names without a code that is the sim's waypoint VPBRT goes by
// VPBRT on the forms.
func firstNames(lists [][]route.Name) []route.Name {
	var names []route.Name

	for _, list := range lists {
		for len(names) < len(list) {
			names = append(names, route.Name{})
		}

		for i, name := range list {
			fix := names[i]

			if names[i].Name == "" {
				names[i] = name
			}

			// The sim's fix a point is goes with it whoever names it, e.g.
			// a reporting point openAIP names: see route.Point.Fix.
			if fix.Fix.Ident == "" {
				fix = name
			}

			names[i].Fix = fix.Fix

			// Besides openAIP's, only the sim's names have a code.
			if names[i].Code == "" {
				names[i].Code = name.Code
			}
		}
	}

	return names
}

// nameLocked gives the route read the names of its ID that came, and
// hands it to each namer's naming, in place of one waiting, unless it
// got all of that namer's or is being named by it; with mu held. The
// local namers log their names of it, see localLogger.
func (s *Server) nameLocked() {
	id := s.src.route.ID
	s.src.route = withNames(s.src.route, s.namesLocked(id))

	s.logLocalNamesLocked()

	for _, n := range s.namings {
		if (n.named.id == id && n.named.done) || n.naming == id {
			continue
		}

		n.naming = id
		n.handed++

		select {
		case <-n.toName:
		default:
		}

		select {
		case n.toName <- toName{route: s.src.route, nth: n.handed}:
		default:
		}
	}
}

// setNames keeps n's names of the route of ID id, all it gets if done,
// and gives the names to the route read, if it is that one, as it
// reports.
func (s *Server) setNames(n *naming, id string, names []route.Name, done bool) bool {
	s.mu.Lock()

	n.named = namedRoute{id: id, names: names, done: done, answered: true}
	if s.src.route == nil || s.src.route.ID != id {
		s.mu.Unlock()

		return false
	}

	s.src.route = withNames(s.src.route, s.namesLocked(id))
	misses := s.missesLocked(id)
	s.mu.Unlock()

	// The namers' Near may read their files: without mu held.
	misses()

	return true
}

// nearer is a namer's route.Nearer, and its names of the route, see
// missesLocked.
type nearer struct {
	near  route.Nearer
	names []route.Name
}

// missesLocked is what logs the points of the route read, of ID id, that
// are left without a name once every namer answered, by what the namers'
// Near tells, e.g. `route: point 6 (Unknown) has no name: nearest openAIP
// reporting point "X" 640 m away, nearest sim waypoint "Y" 1.2 km away`,
// and the radio aids named by the sim's VOR or NDB alone, see logMisses;
// once a route, so as not to log the same again as names are asked for
// again, also where the namers' Near would tell otherwise by then. It
// does nothing before, or without a namer's Near. With mu held.
func (s *Server) missesLocked(id string) func() {
	var nears []nearer

	for _, n := range s.namings {
		if near, ok := n.namer.(route.Nearer); ok {
			nears = append(nears, nearer{near: near, names: n.named.names})
		}
	}

	if len(nears) == 0 || s.missed == id || !s.namedLocked(id) {
		return func() {}
	}

	s.missed = id
	// withNames makes the points anew: these stay as they are.
	points := s.src.route.Points

	return func() { s.logMisses(points, nears) }
}

// logMisses logs each of points without a name with what nears tell of
// it, unless they tell nothing, and so each radio aid that only the sim's
// VOR or NDB names, by its ident, with what the nears that didn't name it
// tell, e.g. `route: point 12 (RadioAid) has no name from openAIP: no
// openAIP VOR or NDB within 0.25 NM, nearest openAIP navaid "RODING"
// (RDG) 740 m away`: one line a point.
func (s *Server) logMisses(points []route.Point, nears []nearer) {
	told := make([][]string, 0, len(nears))
	for _, near := range nears {
		told = append(told, near.near.Near(points))
	}

	for i, p := range points {
		what := "has no name"

		switch {
		case p.Name == "":
		case p.NameFrom == route.FromSim && p.Is(route.TypeRadioAid):
			what = "has no name from openAIP"
		default:
			continue
		}

		if parts := toldOf(i, nears, told); len(parts) > 0 {
			s.log.Printf("route: point %d (%s) %s: %s", i+1, p.Type, what,
				strings.Join(parts, ", "))
		}
	}
}

// toldOf is what told, the Near of each of nears, tells of point i, of
// the nears that didn't name it.
func toldOf(i int, nears []nearer, told [][]string) []string {
	var parts []string

	for k, t := range told {
		named := i < len(nears[k].names) && nears[k].names[i].Name != ""
		if !named && i < len(t) && t[i] != "" {
			parts = append(parts, t[i])
		}
	}

	return parts
}

// withNames is a copy of r with names, and its local names for the
// points names gives none, with the sim's fixes names gives all the
// same: r may be being sent.
func withNames(r *loaded, names []route.Name) *loaded {
	named := *r
	named.Points = slices.Clone(r.Points)

	for i := range named.Points {
		var (
			name route.Name
			has  bool
		)

		if i < len(names) {
			name, has = names[i], true
		}

		if name.Name == "" && i < len(r.local) {
			local := r.local[i]
			local.Fix = name.Fix
			name, has = local, true
		}

		if has {
			p := &named.Points[i]
			p.Name, p.Ident, p.Code, p.NameFrom = name.Name, name.Ident, name.Code, name.From
			p.Fix = nil

			if name.Fix.Ident != "" {
				fix := name.Fix
				p.Fix = &fix
			}
		}
	}

	return &named
}
