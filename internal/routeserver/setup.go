package routeserver

import (
	"errors"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// SetupPath is where the EFB app's POST, with FileHeader and without a
// body, turns the cockpit set-up on, with SetupParam "1", or off, with
// "0": the route plugin and the EFB app set up the cockpit at the
// route's start while it is on, which every answer to them tells, see
// route.Route.CockpitSetup. The answer is SetupState's JSON, or why not
// as text.
const (
	SetupPath  = "/cockpit-setup"
	SetupParam = "on"
)

// SetupDoneParam is what the route plugin's cockpit set-up did, as text,
// in its requests for the route, see route.Route.CockpitSetupDone: at
// most MaxSetupDone bytes are taken.
const (
	SetupDoneParam = "setup"
	MaxSetupDone   = 4608
)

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
// taken.
const (
	NotesParam = "notes"
	MaxNotes   = 3072
)

// maxNoteLines is how many lines of NotesParam are logged at most within
// setupLogWindow, of each client: a set-up logs a few, but any MSFS
// package could send others with each request.
const maxNoteLines = 100

// SetupStateParam is what the route plugin's cockpit set-up does while it
// hasn't done it, as text, in its requests for the route, e.g. that it
// waits for the avionics' power or why it didn't set up, see
// route.Route.CockpitSetupState, taken as SetupDoneParam is. The EFB
// app's own goes as SetupDoneParam, for the log only: see logEFB.
const SetupStateParam = "setupState"

// maxSetupStates is how often what a cockpit set-up does is logged at
// most within setupLogWindow, the route plugin's and the EFB app's
// each, as it changes, and so the EFB app's flight, its pilot log's leg
// and the GPS's waypoints it reads: any MSFS package could send other
// texts with each request. A flight logs a few, so that a copy that runs
// for many flights logs them all.
const (
	maxSetupStates = 100
	setupLogWindow = time.Hour
)

const (
	// setupEvery is how often the switch may be turned at most, and
	// setupsPerHour how often in an hour: any MSFS package can send the
	// request, which writes a file and the log; a pilot taps far less.
	setupEvery    = time.Second
	setupsPerHour = 60
)

// ErrTooManySetups is why the switch wasn't turned once it was
// setupsPerHour times in the last hour; within setupEvery of the last,
// ErrTooSoon is.
var ErrTooManySetups = errors.New(
	"the cockpit set-up was switched too often in the last hour: try again later")

// Setup keeps whether the cockpit set-up is on, across starts: On is
// asked with every answer to the plugins, so it mustn't wait; SetOn
// turns it on or off, saving it only where that changes it, as one step
// with the others, and reports whether it did, or fails where it can't,
// e.g. without a folder for it, with an error for the EFB app's page,
// which goes to the plugins of any package: it names no folder by a full
// path, which holds the Windows user name.
type Setup interface {
	On() bool
	SetOn(on bool) (bool, error)
}

// SetupState is the answer to a POST to SetupPath: whether the cockpit
// set-up is on now.
type SetupState struct {
	On bool `json:"cockpitSetup"`
}

// setupOn is whether the cockpit set-up is on: on without Config's
// Setup, as it is by default.
func (s *Server) setupOn() bool { return s.cfg.Setup == nil || s.cfg.Setup.On() }

// setSetup turns the cockpit set-up on or off for a POST with FileHeader,
// as its SetupParam says, "1" or "0", and answers SetupState's JSON, or
// why not as text: another SetupParam, 400; within setupEvery of the
// last, or beyond setupsPerHour, 429; Setup's error, 500.
func (s *Server) setSetup(w http.ResponseWriter, r *http.Request) {
	var turnOn bool

	switch r.URL.Query().Get(SetupParam) {
	case "1":
		turnOn = true
	case "0":
	default:
		http.Error(w, SetupParam+" must be 1 or 0", http.StatusBadRequest)

		return
	}

	_, err := s.setups.start(setupEvery, setupsPerHour, ErrTooManySetups)
	if err != nil {
		http.Error(w, err.Error(), http.StatusTooManyRequests)

		return
	}

	changed, err := s.cfg.Setup.SetOn(turnOn)
	if err != nil {
		s.log.Printf("route: cockpit set-up not turned %s: %v", onOff(turnOn), err)
		http.Error(w, err.Error(), http.StatusInternalServerError)

		return
	}

	if changed {
		s.log.Printf("route: the EFB turned the cockpit set-up %s", onOff(turnOn))
	}

	s.sendJSON(w, http.StatusOK, SetupState{On: s.cfg.Setup.On()}, "cockpit set-up: send")
}

// onOff is "on" or "off".
func onOff(on bool) string {
	if on {
		return "on"
	}

	return "off"
}

// limiter lets something be asked for once per every and perHour times
// an hour at most: an import, a turn of the cockpit set-up's switch, or
// an aircraft.
type limiter struct {
	mu sync.Mutex
	// asked is when the last perHour were asked for.
	asked hourly
}

// start notes that it is asked for, at the time it returns: ErrTooSoon
// within every of the last, tooMany after perHour in the last hour.
func (l *limiter) start(every time.Duration, perHour int, tooMany error) (time.Time, error) {
	l.mu.Lock()
	defer l.mu.Unlock()

	now := time.Now()
	l.asked.trim(now)

	switch {
	case len(l.asked) > 0 && now.Sub(l.asked[len(l.asked)-1]) < every:
		return time.Time{}, ErrTooSoon
	case len(l.asked) >= perHour:
		return time.Time{}, tooMany
	}

	l.asked = append(l.asked, now)

	return now, nil
}

// undo takes back start's at, of one refused after all: it counts for
// neither every nor perHour.
func (l *limiter) undo(at time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()

	l.asked = slices.DeleteFunc(l.asked, at.Equal)
}

// hourly is when something was done in the last hour, oldest first, to
// count it by the hour: see limiter, and the forms opened for the EFB,
// see formsPerHour.
type hourly []time.Time

// trim drops those an hour or more before now.
func (h *hourly) trim(now time.Time) {
	for len(*h) > 0 && now.Sub((*h)[0]) >= time.Hour {
		*h = (*h)[1:]
	}
}

// oneLine is text, of setupDone, on one line for the log: its lines one
// after the other, after " | ".
func oneLine(text string) string { return strings.ReplaceAll(text, "\n", " | ") }

// setupDone is what the route plugin's set-up did, of its SetupDoneParam
// text, as the EFB app's page shows it: see cleanText, of MaxSetupDone
// bytes at most.
func setupDone(text string) string { return cleanText(text, MaxSetupDone) }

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
