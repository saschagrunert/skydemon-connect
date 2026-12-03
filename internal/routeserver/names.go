package routeserver

import (
	"context"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/route"
)

// naming is the naming of the routes by one namer: toName holds the
// newest route read for it to name, named the names that came last, for
// the route of its ID, and naming the ID of the route being named, ""
// for none.
type naming struct {
	namer  *route.Namer
	toName chan *loaded
	named  namedRoute
	naming string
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

// SetNamer lets the server name routes' points with namers, each on its
// own, see NameRoutes: where two name a point, the first's name goes. A
// nil namer is left out. Call it before serving: a new route is served
// with the names the namers have kept from its first answer on.
func (s *Server) SetNamer(namers ...*route.Namer) {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.namings = nil

	for _, namer := range namers {
		if namer != nil {
			s.namings = append(s.namings, &naming{namer: namer, toName: make(chan *loaded, 1)})
		}
	}
}

// LocalNamer names routes' points from what is on this PC only, see
// SetLocalNamer.
type LocalNamer struct {
	// Names is a name for each of points, empty for one it has none for,
	// at once, e.g. towns from a file.
	Names func(points []route.Point) []route.Name
	// State is what Names names by, e.g. its files' sizes and times, nil
	// for nothing that changes apart from the route: a change reads the
	// route again, as a change to its aircraft does.
	State func() string
}

// SetLocalNamer lets the server name routes' points with locals as each
// is read: at once, as part of the read, which the requests wait for up
// to lookFor, see look; they may be called from any goroutine, one at a
// time. Where two name a point, the first's name goes, and SetNamer's
// namers' before theirs. Call it before serving.
func (s *Server) SetLocalNamer(locals ...LocalNamer) {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.locals = slices.DeleteFunc(slices.Clone(locals), func(l LocalNamer) bool {
		return l.Names == nil
	})
}

// localNames are the local namers' names of points, each point's of the
// first that names it; without mu held, see readRoutes.
func (s *Server) localNames(points []route.Point) []route.Name {
	names := make([]route.Name, len(points))

	for _, local := range s.locals {
		for i, name := range local.Names(points) {
			if i < len(names) && names[i].Name == "" {
				names[i] = name
			}
		}
	}

	return names
}

// localNow is the state of what the local namers name by, see
// LocalNamer.State, "" for none; without mu held, see lookNow.
func (s *Server) localNow() string {
	var b strings.Builder

	for _, local := range s.locals {
		if local.State != nil {
			b.WriteString(local.State())
		}

		b.WriteByte(0)
	}

	return b.String()
}

// NameRoutes names the points of the newest route with SetNamer's namers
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
	s.mu.Lock()
	namings := s.namings
	s.mu.Unlock()

	var wg sync.WaitGroup
	defer wg.Wait()

	for _, n := range namings {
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
		case r := <-n.toName:
			stop()
			wg.Wait()

			// Stopping meanwhile.
			if ctx.Err() != nil {
				return
			}

			one, cancel := context.WithCancel(ctx)
			stop = cancel

			wg.Go(func() { s.name(ctx, one, n, r) })
		}
	}
}

// name names r's points with n's namer, again after the wait it says,
// until it named all it can, ctx is done, e.g. for a newer route, or r
// isn't the route read any more. The namer's requests run until app,
// NameRoutes', is done: a fetch in flight, e.g. of a large country's
// items, ends and is kept for the newer route too, rather than thrown
// away and made again, but no other starts.
func (s *Server) name(app, ctx context.Context, n *naming, r *loaded) {
	defer s.doneNaming(n, r.ID)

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

// doneNaming notes that n no longer names the route of ID id.
func (s *Server) doneNaming(n *naming, id string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if n.naming == id {
		n.naming = ""
	}
}

// withKept is route with the names the namers have kept for it, of those
// that have none for it yet, so that its first answer has them: the
// namers read them from the disk without mu held, which the other
// requests wait for.
func (s *Server) withKept(r *loaded) *loaded {
	s.mu.Lock()

	var unnamed []*naming

	for _, n := range s.namings {
		if n.namer.Kept != nil && n.named.id != r.ID {
			unnamed = append(unnamed, n)
		}
	}

	s.mu.Unlock()

	if len(unnamed) == 0 {
		return r
	}

	kept := make([][]route.Name, len(unnamed))
	for i, n := range unnamed {
		kept[i] = n.namer.Kept(r.Points)
	}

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

	s.src.route = withNames(s.src.route, s.namesLocked(r.ID))

	return s.src.route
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
	var names []route.Name

	for _, n := range s.namings {
		if n.named.id != id {
			continue
		}

		for len(names) < len(n.named.names) {
			names = append(names, route.Name{})
		}

		for i, name := range n.named.names {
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
		}
	}

	return names
}

// nameLocked gives the route read the names of its ID that came, and
// hands it to each namer's naming, in place of one waiting, unless it
// got all of that namer's or is being named by it; with mu held.
func (s *Server) nameLocked() {
	id := s.src.route.ID
	s.src.route = withNames(s.src.route, s.namesLocked(id))

	for _, n := range s.namings {
		if (n.named.id == id && n.named.done) || n.naming == id {
			continue
		}

		n.naming = id

		select {
		case <-n.toName:
		default:
		}

		select {
		case n.toName <- s.src.route:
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

// missesLocked is what logs the points of the route read, of ID id, that
// are left without a name once every namer answered, by what the namers'
// Near tells, e.g. `route: point 6 (Unknown) has no name: nearest openAIP
// reporting point "X" 640 m away, nearest sim waypoint "Y" 1.2 km away`;
// once a route, so as not to log the same again as names are asked for
// again. It does nothing before, or without a namer's Near. With mu held.
func (s *Server) missesLocked(id string) func() {
	var nears []func([]route.Point) []string

	for _, n := range s.namings {
		if n.namer.Near != nil {
			nears = append(nears, n.namer.Near)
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
// it, unless they tell nothing.
func (s *Server) logMisses(points []route.Point, nears []func([]route.Point) []string) {
	told := make([][]string, 0, len(nears))
	for _, near := range nears {
		told = append(told, near(points))
	}

	for i, p := range points {
		if p.Name != "" {
			continue
		}

		var parts []string

		for _, t := range told {
			if i < len(t) && t[i] != "" {
				parts = append(parts, t[i])
			}
		}

		if len(parts) > 0 {
			s.log.Printf("route: point %d (%s) has no name: %s", i+1, p.Type,
				strings.Join(parts, ", "))
		}
	}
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
