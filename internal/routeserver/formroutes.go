package routeserver

import (
	"errors"
	"fmt"
	"net/http"
	"path/filepath"

	"github.com/saschagrunert/skydemon-connect/internal/forms"
	"github.com/saschagrunert/skydemon-connect/internal/ident"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver/formopen"
)

// MaxRoute is formopen's, the highest number of a file's route served.
const MaxRoute = formopen.MaxRoute

// Why a form didn't open: ErrNoRoute and ErrUnreadable, of the route
// served, which MSFSPlan gives too; ErrStopping, which is also why no
// import runs and no aircraft is made once the app stops, see Serve.
// formopen has the others.
var (
	ErrNoRoute    = errors.New("no route saved yet")
	ErrUnreadable = errors.New("the newest route can't be read")
	ErrStopping   = errors.New("SkyDemonConnect is stopping")
)

// OpenVATSIMRoute opens VATSIM's form in the PC's browser, for client, as
// the log says, filled in with the route of the newest file numbered
// number, from 1, see formopen.RouteParam, 0 for the route handed out:
// why not, formopen.ErrNoSuchRoute or formopen.ErrRouteSkipped. It
// doesn't open where the same form opened within formopen.OpenEvery: one
// corrected in SkyDemon meanwhile, e.g. its registration, opens, and so
// does another route than the one that opened last. A nonempty revision
// must match the latest save, see formopen.RevisionParam. It may block
// while the browser starts.
func (s *Server) OpenVATSIMRoute(client string, number int, revision string) error {
	return s.forms.Open(formopen.VATSIM, client, number, revision)
}

// OpenSimBriefRoute opens SimBrief's dispatch page as OpenVATSIMRoute
// opens VATSIM's form, with formopen.OpenEvery of its own.
func (s *Server) OpenSimBriefRoute(client string, number int, revision string) error {
	return s.forms.Open(formopen.SimBrief, client, number, revision)
}

// OpenChartsRoute opens Navigraph Charts with the route as OpenVATSIMRoute
// opens VATSIM's form, with formopen.OpenEvery of its own.
func (s *Server) OpenChartsRoute(client string, number int, revision string) error {
	return s.forms.Open(formopen.Charts, client, number, revision)
}

// formStatus is the status and the text a form's POST is answered with
// for err, why there is no route for it, or why no form opens now, see
// formopen.Config.Status: no route saved, 404; the app stopping, 503;
// SkyDemon's folder, or the newest route, that can't be read is this
// PC's trouble, 503; 0 for others.
func formStatus(err error) (int, string) {
	switch {
	case errors.Is(err, ErrNoRoute):
		return http.StatusNotFound, err.Error()
	case errors.Is(err, ErrStopping):
		return http.StatusServiceUnavailable, err.Error()
	case errors.Is(err, errRoutesFolder):
		// Short, for the EFB app: the log has the folder.
		return http.StatusServiceUnavailable, reasonFor("", err)
	case errors.Is(err, ErrUnreadable):
		// Short too: the error may name the file by its full path, which
		// holds the Windows user name, and the answer goes to the plugins
		// of any package. The log has it.
		return http.StatusServiceUnavailable, unreadableReason
	}

	return 0, ""
}

// airportsNow is Config's Airports now, nil without.
func (s *Server) airportsNow() []position.Airport {
	if s.cfg.Airports == nil {
		return nil
	}

	return s.cfg.Airports()
}

// codes are the official codes of r's points, by index, for the form's
// route, then of its first alternate, if any: openAIP's, or the sim's,
// see route.Point.Code. The namers name only the route's points, so the
// alternate gets the code they kept, see alternateCode. Without mu held.
func (s *Server) codes(r *loaded) []string {
	out := make([]string, 0, len(r.Points)+1)
	for _, p := range r.Points {
		out = append(out, p.Code)
	}

	if r.plan.Alternate() != nil {
		out = append(out, s.alternateCode(r))
	}

	return out
}

// vfrIdents are the idents of the sim's reporting points for VFR among
// points, see formopen.Route.VFR.
func vfrIdents(points []route.Point) []string {
	out := make([]string, len(points))

	for i, p := range points {
		if p.Fix != nil && ident.VFR(p.Fix.Ident) {
			out[i] = p.Fix.Ident
		}
	}

	return out
}

// alternateCode is the official code of r's first alternate, as peeked has
// it, "" without one. Without mu held.
func (s *Server) alternateCode(r *loaded) string {
	alt := r.plan.Alternate()
	if alt == nil {
		return ""
	}

	for _, name := range s.peek([]route.Point{*alt}) {
		return name.Code
	}

	return ""
}

// codedAlternate is the alternateCode of a route, see keptCode.
type codedAlternate struct {
	of   *loaded
	code string
}

// keptCode is alternateCode of r, the route served, looked up anew only
// once r is another, as its file was read again or a namer answered: not
// for each answer. Without mu held.
func (s *Server) keptCode(r *loaded) string {
	kept := s.alternate.Load()
	if kept == nil || kept.of != r {
		kept = &codedAlternate{of: r, code: s.alternateCode(r)}
		s.alternate.Store(kept)
	}

	return kept.code
}

// alternateOf is the first alternate of r, the route served, see
// route.Route.Alternate, nil without one: by the code the forms give it,
// see forms.Alternate, else that of the sim's airport there, among
// airports, as the page names the route's ends by.
func (s *Server) alternateOf(r *loaded, airports []position.Airport) *route.Alternate {
	alt := r.plan.Alternate()
	if alt == nil {
		return nil
	}

	code, at := forms.Alternate(&r.plan, s.keptCode(r), airports)
	if at != "" {
		code = airportAt(alt, airports)
	}

	return &route.Alternate{
		Code: code, Lat: alt.Lat, Lon: alt.Lon,
		LevelFt: alt.LevelFt, FlightLevel: alt.FlightLevel,
	}
}

// formRouteOf is formRoute's route as the forms take it, named for the
// log by the sim's airports known as its form opened.
func (s *Server) formRouteOf(number int, revision string) (*formopen.Route, error) {
	r, err := s.formRoute(number, revision)
	if err != nil {
		return nil, err
	}

	return &formopen.Route{
		Plan:   &r.plan,
		Codes:  s.codes(r),
		VFR:    vfrIdents(r.Points),
		Title:  r.Title(),
		Number: r.RouteNumber,
		Count:  r.RouteCount,
		Name:   func() string { return routeName(r, s.knownAirports()) },
	}, nil
}

// formRoute is the route a form is filled in with: for number 0 the
// newest route, with the names the namer has kept for it, as the route's
// first answer has them, so that the form has their codes at once, see
// withKept; else that of the newest file numbered number, see
// formopen.RouteParam, with the names the namers have kept for it, see
// withKeptOf. Or why there is none: ErrNoRoute, a route that can't be
// read, SkyDemon's folder that can't, errRoutesFolder, formopen.ErrRouteChanged
// for a revision of an earlier save, or why numbered has none.
func (s *Server) formRoute(number int, revision string) (*loaded, error) {
	newest, err := s.readNewest(number, revision)
	if err != nil {
		return nil, err
	}

	if number == 0 {
		return s.withKept(newest), nil
	}

	return s.withKeptOf(newest), nil
}

// numbered is the route of routes, a file's, numbered number, served if
// it is the route served, or why there is none: formopen.ErrNoSuchRoute beyond the
// file's routes, formopen.ErrRouteSkipped for one that couldn't be read, see
// readRoutes.
func numbered(routes []*loaded, served *loaded, number int) (*loaded, error) {
	if number == served.RouteNumber {
		return served, nil
	}

	for _, r := range routes {
		if r.RouteNumber == number {
			return r, nil
		}
	}

	if number <= served.RouteCount {
		return nil, fmt.Errorf(
			"route %d of %d: %w",
			number,
			served.RouteCount,
			formopen.ErrRouteSkipped,
		)
	}

	noun := "routes"
	if served.RouteCount == 1 {
		noun = "route"
	}

	return nil, fmt.Errorf("route %d: %w, of %d %s", number, formopen.ErrNoSuchRoute,
		served.RouteCount, noun)
}

// readNewest is the newest route, or that of the newest file numbered
// number, 0 for the route handed out, see formRoute, or why there is
// none, without the names kept, which withKept reads without mu held.
func (s *Server) readNewest(number int, revision string) (*loaded, error) {
	s.look()

	s.mu.Lock()
	defer s.mu.Unlock()

	return s.newestLocked(number, revision)
}

// newestLocked is readNewest's route of what was read last, with mu held.
func (s *Server) newestLocked(number int, revision string) (*loaded, error) {
	served := s.src.route

	switch {
	case revision != "" && revision != s.src.revision:
		return nil, formopen.ErrRouteChanged
	case served != nil && number != 0:
		return numbered(s.src.routes, served, number)
	case served != nil:
		return served, nil
	case s.src.read.path != "":
		// A look keeps the file it couldn't load.
		return nil, fmt.Errorf("%w: %s: %w", ErrUnreadable, filepath.Base(s.src.read.path),
			s.src.err)
	case s.src.err != nil && !errors.Is(s.src.err, errNoRoutes):
		return nil, s.src.err
	default:
		return nil, ErrNoRoute
	}
}

// minFormRoutes is how many routes of a file the forms can be filled in
// with it takes for them to be offered, see FormRoutes: of one, it is the
// route handed out.
const minFormRoutes = 2

// FormRoutes are the routes of the newest file the forms can be filled
// in with, see OpenVATSIMRoute, by the sim's airports, for the tray's
// menu: nil for a file of one, and while no route is served. served is
// the number of the route the plugins get. The revision goes back with
// the number picked, see formopen.RevisionParam. It never waits, as
// Status: it tells what was looked up last.
func (s *Server) FormRoutes() ([]route.FormRoute, int, string) {
	if s.cfg.Off {
		return nil, 0, ""
	}

	s.mu.Lock()
	got := s.src.shown()
	s.mu.Unlock()

	if got.route == nil {
		return nil, 0, ""
	}

	return formRoutesOf(got.routes, s.knownAirports()), got.route.RouteNumber, got.revision
}

// formRoutesOf are the routes of routes, a file's, the forms can be
// filled in with, named by the sim's airports among airports at their
// ends, see airportsName: nil for fewer than two. Those numbered beyond
// MaxRoute, which formopen.RouteParam can't name, are left out: so a file
// of thousands of routes still answers within MaxProven, each name being
// of two of the sim's codes of position.MaxIdent at most.
func formRoutesOf(routes []*loaded, airports []position.Airport) []route.FormRoute {
	var out []route.FormRoute

	for _, r := range routes {
		if r.RouteNumber > MaxRoute {
			break
		}

		out = append(out,
			route.FormRoute{Number: r.RouteNumber, Name: airportsName(r, airports)})
	}

	if len(out) < minFormRoutes {
		return nil
	}

	return out
}

// formsStopping is why no form opens now, see formopen.Config.Stopping:
// ErrStopping once the server is told to stop, else nil.
func (s *Server) formsStopping() error {
	if s.stopping.Load() {
		return ErrStopping
	}

	return nil
}
