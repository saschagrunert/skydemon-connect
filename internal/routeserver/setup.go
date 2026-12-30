package routeserver

import (
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// SetupPath is where the EFB app's POST, with FileHeader and without a
// body, turns the cockpit set-up on, with SetupParam "1", or off, with
// "0": the route plugin and the EFB app set up the cockpit at the
// route's start while it is on, which every answer to them tells, see
// route.Route.CockpitSetup. With SetupLoadsParam instead, it turns the
// fuel and payload in it on or off alike, see route.Route.CockpitLoads,
// with SetupNextParam the next frequency on COM1's standby, see
// route.Route.CockpitNext, with SetupBugParam the heading bug and course,
// see route.Route.CockpitBug, and with SetupRefuelParam the fuel at a
// stop, see route.Route.CockpitRefuel. The answer is SetupState's JSON, or
// why not as text.
const (
	SetupPath        = "/cockpit-setup"
	SetupParam       = "on"
	SetupLoadsParam  = "loads"
	SetupNextParam   = "next"
	SetupBugParam    = "bug"
	SetupRefuelParam = "refuel"
)

// BugSetParam is what the route plugin last set the heading bug to at
// takeoff or on final, as text, in its requests for the route, e.g.
// "Heading bug 247°, runway 25", see HeadingBug in heading-bug.js: the EFB
// app shows it, see route.Told.CockpitBugDone. At most MaxBugSet bytes are
// taken.
const (
	BugSetParam = "bugSet"
	MaxBugSet   = 512
)

// SetupDoneParam is what the route plugin's cockpit set-up did, as text,
// in its requests for the route, see route.Route.CockpitSetupDone: at
// most MaxSetupDone bytes are taken.
const (
	SetupDoneParam = "setup"
	MaxSetupDone   = 4608
)

// SetupRunParam is the number of the cockpit set-up SetupDoneParam tells
// of, with it, see route.Route.CockpitSetupRun: another for each the route
// plugin ran, also once MSFS loaded it anew, and the same while that
// set-up reads its values again. By it, the log and the EFB app's page
// tell another set-up from the one they have.
const SetupRunParam = "setupRun"

// SetupPlanParam is a number that tells the fuel and payload apart that the
// cockpit set-up SetupDoneParam tells of was to load, with it, see
// route.Route.CockpitSetupPlan: those of the route it began with, which may
// be saved again meanwhile. By it, the EFB app's page doesn't take the
// newest route's for loaded then. None after the airport alone. While a
// set-up waits for the avionics' power, those it loaded meanwhile, by which
// the page tells whose SetupStateParam says are loaded.
const SetupPlanParam = "setupPlan"

// FreqsParam is the departure's frequencies in the sim, as text, as the
// cockpit set-up of the route plugin or of the EFB app looked them up,
// in their requests for the route, for the log only, see logFreqs: at
// most MaxFreqs bytes are taken.
const (
	FreqsParam = "freqs"
	MaxFreqs   = 3072
)

// NotesParam is what a plugin's cockpit set-up logged of how it set the
// cockpit, one line each, as text, in its requests for the route, for
// the log only, see logNotes: how it stepped the autopilot's altitude,
// what the aircraft holds of it where not taken, and the fuel watch's
// sets of the fuel totalizer, which the instrument's console, MSFS's
// developer mode's, has else only. A plugin sends each once, with the
// next request that SkyDemonConnect answers: at most MaxNotes bytes are
// taken. A line that starts with HooksNote says instead which hooks into
// the avionics or the EFB the script found as it started, see logNotes,
// one with FlownNote what the EFB app's pilot log does with the SID and the
// STAR of a SimBrief plan, and one with ErrorNote an error of the script's.
const (
	NotesParam = "notes"
	MaxNotes   = 4608
	HooksNote  = "hooks: "
	FlownNote  = "pilot log: "
)

// maxNoteLines is how many lines of NotesParam are logged at most within
// setupLogWindow, of each client: a set-up logs a few, but any MSFS
// package could send others with each request.
const maxNoteLines = 100

// SetupStateParam is what the route plugin's cockpit set-up does while it
// hasn't done it, as text, in its requests for the route, e.g. that it
// waits for the avionics' power or why it didn't set up, and beside
// SetupDoneParam what it has yet to do after it, e.g. that it waits to
// start over with a tap, see CockpitSetup.pending in cockpit.js and
// route.Route.CockpitSetupState, taken as SetupDoneParam is. The EFB
// app's own goes as SetupDoneParam, for the log only: see logEFB.
const SetupStateParam = "setupState"

// PlanParam is the avionics' flight plan once that is no longer the route
// as the route plugin loaded it, e.g. with an approach, as text, in its
// requests for the route, see AvionicsPlan in avionics-plan.js: the EFB
// app's pilot log follows it, see route.Told.AvionicsPlan. SkyDemonConnect
// hands it on without reading it: one longer than MaxPlan bytes is
// dropped, not cut, as a part would be another flight plan.
const (
	PlanParam = "plan"
	MaxPlan   = 3072
)

// ProceduresParam is the SID and the STAR loaded in the avionics' flight
// plan, by their names, and the altitudes and speeds those and the approach
// limit it to, beside PlanParam, whose points they are above and at, see
// AvionicsPlan in avionics-plan.js and route.Told.AvionicsProcedures: apart
// from it, as an EFB app from before it reads no flight plan with more in it
// than it knows. Behind them is the approach loaded, for the EFB app's card,
// see approachText in route-plugin's approach.js, also without a route sent.
// It is handed on so too, one longer than MaxProcedures bytes dropped.
const (
	ProceduresParam = "procedures"
	MaxProcedures   = 900
)

// maxSetupStates is how often what a cockpit set-up does is logged at
// most within setupLogWindow, the route plugin's and the EFB app's each,
// as it changes, and so the EFB app's flight, its pilot log's leg, the
// GPS's waypoints it reads, the route the route plugin failed to load,
// with why, the one of too many points for it, and what it did with its
// route: any MSFS package could send other texts with each request. A
// flight logs a few, so that a copy that runs for many flights logs them
// all.
const (
	maxSetupStates = 100
	setupLogWindow = time.Hour
)

// setupsPerHour is how often the switches may be turned in an hour at
// most, all together: any MSFS package can send the request, which
// writes a file and the log; a pilot taps far less. One right after the
// other is fine: a pilot turns several, and the EFB app sends the taps in
// the browser's window together.
const setupsPerHour = 60

// ErrTooManySetups is why the switch wasn't turned once it was
// setupsPerHour times in the last hour.
var ErrTooManySetups = errors.New(
	"the cockpit set-up was switched too often in the last hour: try again later")

// Setup keeps whether the cockpit set-up, or the fuel and payload in
// it, or the next frequency on standby, is on, across starts: On is
// asked with every answer to the plugins, so it mustn't wait; SetOn
// turns it on or off, saving it only where that changes it, as one step
// with the others, and reports whether it did, or fails where it can't,
// e.g. without a folder for it, with an error for the EFB app's page,
// which goes to the plugins of any package: it names no folder by a
// full path, which holds the Windows user name.
type Setup interface {
	On() bool
	SetOn(on bool) (bool, error)
}

// SetupState is the answer to a POST to SetupPath: whether the cockpit
// set-up, the fuel and payload in it, the next frequency on standby, the
// heading bug and course and the fuel at a stop are on now.
type SetupState struct {
	On     bool `json:"cockpitSetup"`
	Loads  bool `json:"cockpitLoads"`
	Next   bool `json:"cockpitNext"`
	Bug    bool `json:"cockpitBug"`
	Refuel bool `json:"cockpitRefuel"`
}

// setupState is SetupState now: on without Config's Setup, SetupLoads,
// SetupNext, SetupBug and SetupRefuel, as by default.
func (s *Server) setupState() SetupState {
	return SetupState{
		On:     s.cfg.Setup == nil || s.cfg.Setup.On(),
		Loads:  s.cfg.SetupLoads == nil || s.cfg.SetupLoads.On(),
		Next:   s.cfg.SetupNext == nil || s.cfg.SetupNext.On(),
		Bug:    s.cfg.SetupBug == nil || s.cfg.SetupBug.On(),
		Refuel: s.cfg.SetupRefuel == nil || s.cfg.SetupRefuel.On(),
	}
}

// switchOf is the switch a POST of query turns, with its parameter and what
// the log calls it: the fuel and payload's of SetupLoadsParam, the next
// frequency's of SetupNextParam, the heading bug's of SetupBugParam, that
// of the fuel at a stop of SetupRefuelParam, but with SetupParam, or none of
// them, the cockpit set-up's.
func (s *Server) switchOf(query url.Values) (Setup, string, string) {
	switch {
	case query.Has(SetupParam):
	case s.cfg.SetupLoads != nil && query.Has(SetupLoadsParam):
		return s.cfg.SetupLoads, SetupLoadsParam, "the fuel and payload in the cockpit set-up"
	case s.cfg.SetupNext != nil && query.Has(SetupNextParam):
		return s.cfg.SetupNext, SetupNextParam, "the next frequency on standby"
	case s.cfg.SetupBug != nil && query.Has(SetupBugParam):
		return s.cfg.SetupBug, SetupBugParam, "the heading bug and course"
	case s.cfg.SetupRefuel != nil && query.Has(SetupRefuelParam):
		return s.cfg.SetupRefuel, SetupRefuelParam, "refuel at stops"
	}

	return s.cfg.Setup, SetupParam, "the cockpit set-up"
}

// setSetup turns the switch of switchOf on or off for a POST with
// FileHeader, as its parameter says, "1" or "0", and answers SetupState's
// JSON, or why not as text: another value, or none, 400; beyond
// setupsPerHour, 429; the Setup's error, 500.
func (s *Server) setSetup(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	setup, param, what := s.switchOf(query)

	var turnOn bool

	switch query.Get(param) {
	case "1":
		turnOn = true
	case "0":
	default:
		http.Error(w, param+" must be 1 or 0", http.StatusBadRequest)

		return
	}

	_, err := s.setups.Start(0, setupsPerHour, ErrTooManySetups)
	if err != nil {
		http.Error(w, err.Error(), http.StatusTooManyRequests)

		return
	}

	changed, err := setup.SetOn(turnOn)
	if err != nil {
		s.log.Printf("route: %s not turned %s: %v", what, onOff(turnOn), err)
		http.Error(w, err.Error(), http.StatusInternalServerError)

		return
	}

	if changed {
		s.log.Printf("route: the EFB turned %s %s", what, onOff(turnOn))
	}

	s.sendJSON(w, http.StatusOK, s.setupState(), "cockpit set-up: send")
}

// onOff is "on" or "off".
func onOff(on bool) string {
	if on {
		return "on"
	}

	return "off"
}

// oneLine is text, of setupDone, on one line for the log: its lines one
// after the other, after " | ".
func oneLine(text string) string { return strings.ReplaceAll(text, "\n", " | ") }

// setupDone is what the route plugin's set-up did, of its SetupDoneParam
// text, as the EFB app's page shows it: see cleanText, of MaxSetupDone
// bytes at most.
func setupDone(text string) string { return cleanText(text, MaxSetupDone) }

// planText is the avionics' flight plan text, of PlanParam, or that of its
// SID and STAR, of ProceduresParam: "" for one of more than most bytes or of
// more than a line of clean text, see cleanText.
func planText(text string, most int) string {
	if len(text) > most || strings.Contains(text, "\n") || cleanText(text, most) != text {
		return ""
	}

	return text
}

// setupNumber is the number text, of SetupRunParam or SetupPlanParam, is:
// 0, none, for one that isn't above 0.
func setupNumber(text string) int64 {
	n, err := strconv.ParseInt(text, 10, 64)
	if err != nil {
		return 0
	}

	return max(n, 0)
}

// cleanText is a plugin's text, for its page or the log: valid UTF-8,
// without control characters but line breaks, nor format characters,
// e.g. U+202E, which would turn the text around, nor the line and
// paragraph separators, U+2028 and U+2029, which would start a line of
// the log, at most maxBytes bytes, cut at a line's end where longer.
func cleanText(text string, maxBytes int) string {
	text = strings.Map(func(r rune) rune {
		if r != '\n' &&
			(unicode.IsControl(r) || unicode.In(r, unicode.Cf, unicode.Zl, unicode.Zp)) {
			return -1
		}

		return r
	}, strings.ToValidUTF8(text, ""))

	if len(text) <= maxBytes {
		return text
	}

	cut := text[:maxBytes]
	if i := strings.LastIndexByte(cut, '\n'); i > 0 {
		return cut[:i]
	}

	return prose.CutBytes(text, maxBytes)
}
