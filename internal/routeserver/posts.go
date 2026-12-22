package routeserver

import (
	"net/http"

	"github.com/saschagrunert/skydemon-connect/internal/routeserver/formopen"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver/weatherpost"
)

// FileHeader is "1" in the EFB app's POST to /vatsim, which opens VATSIM's
// flight plan form in the PC's browser, to /simbrief, which opens
// SimBrief's dispatch page, and to AircraftPath, MeasuredPath, ImportPath,
// AnswerPath, SetupPath, PickPath, AskPluginPath, WeatherPath and
// WindowPath. A web page can't send it: a header of its own makes the
// browser ask first, with a preflight, which only the sim's coui:// pages
// are answered.
const FileHeader = "Skydemonconnect-File"

// WeatherPath is where the EFB app's POST, with FileHeader, hands over
// the sim's METARs, which the body tells as WeatherPost's JSON, for
// GDL90, see Weather: while it wants them, as each answer to the EFB
// app tells, see route.Route.GDL90Weather. weatherpost.Handler answers
// it.
const WeatherPath = "/weather"

// WeatherSetParam is, in a POST to WeatherPath, the set of the sim's
// METARs the EFB app looked them up for, see weatherpost.SetParam.
const WeatherSetParam = weatherpost.SetParam

// WeatherNotesParam is, in a POST to WeatherPath, how the EFB app's
// lookups of the METARs went, for the log, MaxWeatherNotes bytes at most,
// see weatherpost.NotesParam.
const (
	WeatherNotesParam = weatherpost.NotesParam
	MaxWeatherNotes   = weatherpost.MaxNotes
)

// MaxMETARs is how many METARs a POST to WeatherPath takes at most, see
// weatherpost.MaxMETARs.
const MaxMETARs = weatherpost.MaxMETARs

// Weather takes the sim's METARs for GDL90, see weatherpost.Weather.
type Weather = weatherpost.Weather

// WeatherPost is the body of a POST to WeatherPath, see weatherpost.Post.
type WeatherPost = weatherpost.Post

// PostedMETAR is a METAR of a WeatherPost, see weatherpost.PostedMETAR.
type PostedMETAR = weatherpost.PostedMETAR

// ErrTooManyWeather is why METARs weren't taken once too many POSTs of
// them came in the last hour, see weatherpost.ErrTooMany.
var ErrTooManyWeather = weatherpost.ErrTooMany

// weatherSet is Config's Weather's set of the sim's METARs, see Weather:
// 0, not wanted, without.
func (s *Server) weatherSet() int {
	if s.cfg.Weather == nil {
		return 0
	}

	return s.cfg.Weather.WeatherSet()
}

// serveForm opens VATSIM's form, for /vatsim, or SimBrief's page, for
// /simbrief, in the PC's browser for a POST of the sim's, with FileHeader,
// and answers the preflight before it. The form uses the newest file, see
// RouteParam and RevisionParam, and formopen.Opener.Serve. /aircraft
// makes an aircraft profile alike, see makeAircraft, /measured keeps the
// cruise measured for it, see keepMeasured, /simbrief-import imports the
// pilot's latest SimBrief plan, see importPlan,
// /simbrief-answer answers its question, see answerPlan, /cockpit-setup
// turns the cockpit set-up on or off, see setSetup, /pick-route picks the
// route handed out, see pickRoute, /ask-plugin has the route plugin load
// it or set up the cockpit, see askPlugin, /weather takes the sim's
// METARs, see weatherpost.Handler, and /efb-page the EFB app's page, see
// Window. Any other path, or one the server
// can't answer now, see postFor, is not found, whatever its origin; to the
// others, a request of a foreign origin is 403, and then a POST without
// FileHeader.
func (s *Server) serveForm(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")

	// Before the origin's check, so that a web page probing for the
	// server uses up none of the refused origins logged, see maxRefused.
	post := s.postFor(r.URL.Path)
	if post == nil {
		http.NotFound(w, r)

		return
	}

	switch allowed := s.allowOrigin(w, r.Header.Get("Origin"), withoutOrigin, proofExposed); {
	case !allowed:
		http.Error(w, "forbidden", http.StatusForbidden)
	case r.Method == http.MethodOptions &&
		r.Header.Get("Access-Control-Request-Method") == http.MethodPost:
		w.Header().Set("Access-Control-Allow-Methods", http.MethodPost)
		w.Header().Set("Access-Control-Allow-Headers", FileHeader)
		w.WriteHeader(http.StatusNoContent)
	case r.Method != http.MethodPost:
		w.Header().Set("Allow", http.MethodPost)
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	default:
		post(w, r)
	}
}

// postFor is what answers a POST to path, with FileHeader only, see
// fileOnly: nil for a path of none, or one the server can't answer
// now, see postOf. While SkyDemon routes are off, refuseOff answers each
// but WeatherPath and WindowPath, which aren't of the routes, also
// without what it takes.
func (s *Server) postFor(path string) func(http.ResponseWriter, *http.Request) {
	post, can, known := s.postOf(path)

	switch {
	case !known:
		return nil
	case s.cfg.Off && path != WeatherPath && path != WindowPath:
		return fileOnly(s.refuseOff)
	case !can:
		return nil
	}

	return fileOnly(post)
}

// postOf is what answers a POST to path, whether the server can now, as
// Config has what it takes, e.g. Open for the forms, and whether path is
// one of the POSTs at all.
func (s *Server) postOf(path string) (func(http.ResponseWriter, *http.Request), bool, bool) {
	switch path {
	case WeatherPath:
		return s.weather.ServeHTTP, s.weather != nil, true
	case WindowPath:
		return s.takeWindow, s.window != nil, true
	case VATSIMPath:
		return s.filePost(formopen.VATSIM), s.cfg.Open != nil, true
	case SimBriefPath:
		return s.filePost(formopen.SimBrief), s.cfg.Open != nil, true
	case ImportPath:
		return s.importPlan, s.cfg.Importer != nil, true
	case AnswerPath:
		return s.answerPlan, s.cfg.Answer != nil, true
	case SetupPath:
		return s.setSetup, s.cfg.Setup != nil, true
	case PickPath:
		return s.pickRoute, true, true
	case AskPluginPath:
		return s.askPlugin, true, true
	}

	return s.aircraftPostOf(path)
}

// aircraftPostOf is postOf of the paths of Create SkyDemon aircraft.
func (s *Server) aircraftPostOf(path string) (
	func(http.ResponseWriter, *http.Request), bool, bool,
) {
	switch path {
	case AircraftPath:
		return s.makeAircraft, s.cfg.Aircraft != nil, true
	case MeasuredPath:
		return s.keepMeasured, s.cfg.Measured != nil, true
	}

	return nil, false, false
}

// filePost is what answers a POST for f, see formopen.Opener.Serve.
func (s *Server) filePost(f formopen.Form) func(http.ResponseWriter, *http.Request) {
	return func(w http.ResponseWriter, r *http.Request) { s.forms.Serve(w, r, f) }
}

// fileOnly is post for a POST with FileHeader, 403 for one without: each
// POST needs it, here once, so that none can do without.
func fileOnly(
	post func(http.ResponseWriter, *http.Request),
) func(http.ResponseWriter, *http.Request) {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get(FileHeader) != "1" {
			http.Error(w, "forbidden", http.StatusForbidden)

			return
		}

		post(w, r)
	}
}

// refuseOff answers a POST of the EFB app's, for a form, an aircraft, a
// cruise measured, an import, its answer, the cockpit set-up, the route
// handed out or the route plugin, while SkyDemon routes are off, see
// Config.Off: 503, with RoutesOffReason, or Config.OffReason, which the EFB
// app shows.
func (s *Server) refuseOff(w http.ResponseWriter, _ *http.Request) {
	http.Error(w, s.offReason, http.StatusServiceUnavailable)
}
