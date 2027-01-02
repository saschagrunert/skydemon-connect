package routeserver

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/distances"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// DistancesPath is where the EFB app's POST, with FileHeader, asks what the
// route's aircraft needs to take off and to land, which the body tells as
// DistancesAsk's JSON. The answer is DistancesAnswer's JSON, or why not as
// text.
const DistancesPath = "/distances"

// DistancesAsk is what the EFB app asks: Route is the ID of the route its
// fields are of, whose aircraft is counted by. nil is a field it doesn't ask
// for.
type DistancesAsk struct {
	Route string `json:"route"`
	// Own are the pilot's own distances to keep first, and CrossLimitKt their
	// OwnFigures.CrossLimitKt, each nil to change nothing.
	Own          *distances.Own   `json:"own"`
	CrossLimitKt *int             `json:"crossLimitKt,omitempty"`
	From         *distances.Field `json:"from"`
	To           *distances.Field `json:"to"`
	Alternate    *distances.Field `json:"alternate"`
}

// DistancesAnswer answers a DistancesAsk, each field asked for by its own.
type DistancesAnswer struct {
	Known     distances.Known `json:"known"`
	From      *distances.Sums `json:"from"`
	To        *distances.Sums `json:"to"`
	Alternate *distances.Sums `json:"alternate"`
	// Rotates are the handbook's speeds to rotate at with From's mass, none
	// without From.
	Rotates []distances.Rotate `json:"rotates"`
	Finals  DistancesFinals    `json:"finals"`
	// CrossLimitKt is OwnFigures.CrossLimitKt of the aircraft.
	CrossLimitKt int `json:"crossLimitKt"`
}

// DistancesFinals are the handbook's speeds on final with the mass of To and
// of Alternate, nil without that field or such a speed.
type DistancesFinals struct {
	To        *distances.Final `json:"to"`
	Alternate *distances.Final `json:"alternate"`
}

// OwnFigures are the pilot's own figures of an aircraft, 0 for none: its
// distances, and the most crosswind the pilot wants with it, in whole kt.
type OwnFigures struct {
	distances.OwnOf

	CrossLimitKt int `json:"crossLimitKt"`
}

// Distances are those of o.
func (o *OwnFigures) Distances() distances.Own {
	return distances.Own{TakeoffM: o.TakeoffM, LandingM: o.LandingM}
}

// IsValid reports whether o has only figures an aircraft may have.
func (o *OwnFigures) IsValid() bool {
	return o.Distances().Valid() && o.CrossLimitKt >= 0 && o.CrossLimitKt <= mostLimitKt
}

// IsNone reports whether o has no figure.
func (o *OwnFigures) IsNone() bool {
	return o.Distances() == distances.Own{} && o.CrossLimitKt == 0
}

// OwnDistances keeps the pilot's own figures by aircraft, as SkyDemon names
// it: Of are its, none where nothing is kept or can't be read, and Keep keeps
// what change makes of them, or lets go of them, with none left. Its error goes
// to the plugins of any package, so it names no folder by a full path.
type OwnDistances interface {
	Of(name, registration string) OwnFigures
	Keep(name, registration string, change func(own *OwnFigures)) error
}

const (
	// maxDistancesAsk bounds the JSON of a DistancesAsk, in bytes, and
	// maxEnds the ends of a field's runways: far more than an airport has.
	maxDistancesAsk = 32 << 10
	maxEnds         = 80
	// mostLimitKt is the most of OwnFigures.CrossLimitKt, as the planner's.
	mostLimitKt = 99
	// ownEvery is how often own figures are kept at most, and ownPerHour how
	// often in an hour: any MSFS package can send them, which writes a file.
	// The EFB app sends them once the pilot stopped tapping.
	ownEvery   = time.Second
	ownPerHour = 120
)

// Why distances aren't answered.
var (
	// ErrTooManyOwn: ownPerHour own figures were kept in the last hour; within
	// ownEvery of the last, pace.ErrTooSoon is.
	ErrTooManyOwn = errors.New("own figures changed too often in the last hour: try again later")
	errDistances  = errors.New("no request for distances")
	errNoAircraft = errors.New("the route names no aircraft to keep own figures for")
)

// runwayName is a runway's number, with its side.
var runwayName = regexp.MustCompile(`^[0-9A-Za-z]{1,8}$`)

// within is what a number may be at most and at least: beyond, it is no
// airfield's, nor its air's.
type within struct{ from, to float64 }

// holds reports whether x is a number within w.
func (w within) holds(x float64) bool { return position.Finite(x) && x >= w.from && x <= w.to }

// may reports whether x points to a number within w, or to none.
func (w within) may(x *float64) bool { return x == nil || w.holds(*x) }

// sums answers the EFB app's POST with FileHeader with what the aircraft of
// the route it names needs on the runways its body tells, see DistancesAsk,
// and keeps the pilot's own figures first, if it has any: a body that isn't
// the EFB app's, 422, logged at most once a minute; a route not known, see
// askedRoute, 409; own figures more often than the limits above let through,
// 429; the keeper's error, 503, as the EFB app asks again then.
func (s *Server) sums(w http.ResponseWriter, r *http.Request) {
	// ServeHTTP set a deadline for it: the server has no read timeout.
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxDistancesAsk))
	if err != nil {
		w.Header().Set("Connection", "close")
		http.Error(w, "the request can't be read", http.StatusBadRequest)

		return
	}

	ask, err := parseDistances(body)
	if err != nil {
		s.refuseDistances(w, err)

		return
	}

	served := s.askedRoute(ask.Route)
	if served == nil {
		http.Error(w, ErrRouteGone.Error(), http.StatusConflict)

		return
	}

	if ask.Own != nil || ask.CrossLimitKt != nil {
		status, err := s.keepOwn(served.plan.Aircraft.Name, served.plan.Aircraft.Registration, ask)
		if err != nil {
			http.Error(w, err.Error(), status)

			return
		}
	}

	s.sendJSON(w, http.StatusOK, s.answerDistances(served, ask), "distances: send")
}

// keepOwn keeps the pilot's own figures that ask has for the aircraft of the
// name and registration, or says why not, with the answer's status.
func (s *Server) keepOwn(name, registration string, ask *DistancesAsk) (int, error) {
	if name == "" && registration == "" {
		return http.StatusUnprocessableEntity, errNoAircraft
	}

	_, err := s.owns.Start(ownEvery, ownPerHour, ErrTooManyOwn)
	if err != nil {
		return http.StatusTooManyRequests, err
	}

	err = s.cfg.Distances.Keep(name, registration, func(own *OwnFigures) {
		if ask.Own != nil {
			own.TakeoffM, own.LandingM = ask.Own.TakeoffM, ask.Own.LandingM
		}

		if ask.CrossLimitKt != nil {
			own.CrossLimitKt = *ask.CrossLimitKt
		}
	})
	if err != nil {
		return http.StatusServiceUnavailable, err
	}

	return http.StatusOK, nil
}

// answerDistances answers ask for the aircraft of served.
func (s *Server) answerDistances(served *loaded, ask *DistancesAsk) *DistancesAnswer {
	plane := &served.plan.Aircraft
	counted := distances.Aircraft{
		Type: simbrief.TypeOf(&flightplan.Aircraft{Type: plane.Type}), Name: plane.Name,
	}

	if p := served.plan.Profile; p != nil {
		counted.MaxKg, counted.FuelKgPerL = p.MaxKg, p.FuelKgPerL
	}

	own := s.cfg.Distances.Of(plane.Name, plane.Registration)
	figures := distances.For(counted, own.Distances())
	answer := &DistancesAnswer{
		Known: figures.Known(), Rotates: []distances.Rotate{}, CrossLimitKt: own.CrossLimitKt,
	}

	if ask.From != nil {
		answer.Rotates = figures.Rotates(ask.From.Kg)
	}

	if ask.To != nil {
		answer.Finals.To = figures.Final(ask.To.Kg)
	}

	if ask.Alternate != nil {
		answer.Finals.Alternate = figures.Final(ask.Alternate.Kg)
	}

	for _, place := range []struct {
		field *distances.Field
		sums  **distances.Sums
		told  *toldLog
		name  func() string
	}{
		{ask.From, &answer.From, &s.once.sumsFrom, func() string {
			return s.endName(served, 0)
		}},
		{ask.To, &answer.To, &s.once.sumsTo, func() string {
			return s.endName(served, len(served.Points)-1)
		}},
		{ask.Alternate, &answer.Alternate, &s.once.sumsAlternate, func() string {
			return s.alternateName(served)
		}},
	} {
		if place.field == nil {
			continue
		}

		sums := figures.Sums(place.field)
		*place.sums = &sums

		s.logSums(place.told, served.ID, place.field.Op, &sums, place.name)
	}

	return answer
}

// endName is the code of the sim's airport at the point i of r, as the EFB
// app names it, for the log.
func (s *Server) endName(r *loaded, i int) string {
	if code := airportAt(&r.Points[i], s.knownAirports()); code != "" {
		return code
	}

	return "an airfield without a code"
}

// alternateName is endName of r's alternate.
func (s *Server) alternateName(r *loaded) string {
	alternate := s.alternateOf(r, s.knownAirports())
	if alternate == nil || alternate.Code == "" {
		return "an alternate without a code"
	}

	return alternate.Code
}

// logSums logs sums for task at the airfield of name, once its runway, what was
// counted of that, or its verdict is another than told last: not each figure,
// which changes with every litre burned.
func (s *Server) logSums(
	told *toldLog, id string, task distances.Op, sums *distances.Sums, name func() string,
) {
	key, text := string(task), ": "+sums.Reason

	if len(sums.Ends) > 0 {
		first := &sums.Ends[0]
		key = strings.Join([]string{key, first.Name, first.About, string(first.Verdict)}, "\n")
		text = endText(first, sums.Reason)
	}

	logIt, until := s.once.changed(told, id+"\n"+key+"\n"+sums.Reason, time.Now())
	if logIt {
		s.log.Printf("distances: %s at %s%s", task, name(), text)
	}

	s.logCapped("the "+string(task)+" distance", maxSetupStates, until)
}

// endText is what is needed on end, for the log, or why that isn't known: its
// own reason, or else, of all of them.
func endText(end *distances.EndSums, reason string) string {
	text := fmt.Sprintf(" %s, %s m, %s: ", end.Name, prose.Thousands(end.AvailableM), end.About)

	switch {
	case end.Verdict != distances.None && end.LeftM < 0:
		return fmt.Sprintf("%sneeds %s m, %s m too short", text,
			prose.Thousands(end.NeedM), prose.Thousands(-end.LeftM))
	case end.Verdict != distances.None:
		return fmt.Sprintf("%sneeds %s m, %s m left", text,
			prose.Thousands(end.NeedM), prose.Thousands(end.LeftM))
	case end.Reason != "":
		reason = end.Reason
	}

	return text + reason
}

// refuseDistances answers a request parseDistances refused with err, 422,
// logged at most once per pace.LogEvery.
func (s *Server) refuseDistances(w http.ResponseWriter, err error) {
	if s.invalidSums.Take(time.Now()) {
		s.log.Printf("distances: %v; the next ones for a minute aren't logged", err)
	}

	http.Error(w, err.Error(), http.StatusUnprocessableEntity)
}

// parseDistances reads a DistancesAsk of body, JSON with no other fields, and
// checks it: the package distances takes each number as it is.
func parseDistances(body []byte) (*DistancesAsk, error) {
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.DisallowUnknownFields()

	var ask DistancesAsk

	err := dec.Decode(&ask)
	if err != nil {
		return nil, fmt.Errorf("%w: %s", errDistances, prose.OneLineErr(err))
	}

	if strings.TrimSpace(string(body[dec.InputOffset():])) != "" {
		return nil, fmt.Errorf("%w: more follows it", errDistances)
	}

	if what := wrongOwn(&ask); what != "" {
		return nil, fmt.Errorf("%w: %s", errDistances, what)
	}

	for _, field := range []*distances.Field{ask.From, ask.To, ask.Alternate} {
		if field == nil {
			continue
		}

		if what := wrongOf(field); what != "" {
			return nil, fmt.Errorf("%w: %s", errDistances, what)
		}
	}

	return &ask, nil
}

// wrongOwn is what of ask's own figures isn't an aircraft's, "" for nothing.
func wrongOwn(ask *DistancesAsk) string {
	if own := ask.Own; own != nil && !own.Valid() {
		return fmt.Sprintf("own distances of %d m and %d m", own.TakeoffM, own.LandingM)
	}

	if kt := ask.CrossLimitKt; kt != nil && (*kt < 0 || *kt > mostLimitKt) {
		return fmt.Sprintf("a limit of %d kt", *kt)
	}

	return ""
}

// wrongOf is what of field isn't an airfield's, "" for nothing.
func wrongOf(field *distances.Field) string {
	switch {
	case !field.Op.Valid():
		return "neither a takeoff nor a landing"
	case !field.State.Valid():
		return "a state of the runway that is none"
	case len(field.Ends) > maxEnds:
		return fmt.Sprintf("%d runways", len(field.Ends))
	}

	if what := wrongAir(field); what != "" {
		return what
	}

	for i := range field.Ends {
		if what := wrongOfEnd(&field.Ends[i]); what != "" {
			return what
		}
	}

	return ""
}

// wrongAir is what of field's numbers is beyond any aircraft's, airfield's or
// air's, "" for nothing.
func wrongAir(field *distances.Field) string {
	wind := distances.Wind{}
	if field.Wind != nil {
		wind = *field.Wind
	}

	switch {
	case !(within{0, 1e6}).holds(field.Kg):
		return fmt.Sprintf("a mass of %g kg", field.Kg)
	case !(within{-2000, 30000}).may(field.ElevationFt):
		return fmt.Sprintf("an elevation of %g ft", *field.ElevationFt)
	case !(within{800, 1200}).may(field.QNH):
		return fmt.Sprintf("a pressure of %g hPa", *field.QNH)
	case !(within{-100, 100}).may(field.TempC):
		return fmt.Sprintf("a temperature of %g °C", *field.TempC)
	case !(within{0, 360}).holds(float64(wind.Deg)), !(within{0, 300}).holds(float64(wind.Kt)):
		return fmt.Sprintf("a wind of %d° and %d kt", wind.Deg, wind.Kt)
	case !(within{0, maxRunwayM}).holds(float64(field.LessM)):
		return fmt.Sprintf("a runway shorter by %d m", field.LessM)
	}

	return ""
}

// maxRunwayM is far more than the longest there is, a dry lake's.
const maxRunwayM = 50000

// wrongOfEnd is what of end isn't a runway's, "" for nothing.
func wrongOfEnd(end *distances.End) string {
	switch {
	case !runwayName.MatchString(end.Name):
		return "a runway without a number"
	case !(within{0, 360}).may(end.Course):
		return fmt.Sprintf("a course of %g°", *end.Course)
	case !(within{0, maxRunwayM}).holds(end.LengthM) ||
		!(within{0, maxRunwayM}).holds(end.ThresholdM):
		return fmt.Sprintf("a runway of %g m, its threshold displaced by %g m",
			end.LengthM, end.ThresholdM)
	case !(within{-100, 100}).may(end.UpPercent):
		return fmt.Sprintf("a slope of %g %%", *end.UpPercent)
	case !isSurface(end.Surface):
		return "a surface that is none"
	}

	return ""
}

// isSurface reports whether surface is one of the package's.
func isSurface(surface distances.Surface) bool {
	switch surface {
	case distances.Asphalt, distances.Concrete, distances.Paved, distances.Grass,
		distances.Gravel, distances.Earth, distances.Sand, distances.Snow, distances.Ice,
		distances.Unknown:
		return true
	}

	return false
}
