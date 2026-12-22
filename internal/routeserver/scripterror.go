package routeserver

import (
	"net/http"
	"regexp"
	"strings"
	"time"
)

// ScriptErrorPath is where the route plugin's and the EFB app's scripts
// tell, with a GET, that they didn't start in the sim, e.g. as an update of
// MSFS took away what they use, with why as ErrorParam, for the log only:
// they then send none of the requests for the route, whose notes tell
// their other errors, see ErrorNote. ScriptParam names the script,
// ScriptEFB or ScriptRoutePlugin. It is a path of its own so that it never
// counts as avionics asking for routes, for which the EFB app would leave
// the route to a plugin that doesn't run, as a request for the route of a
// client not known would, see clientOf.
const (
	ScriptErrorPath   = "/script-error"
	ScriptParam       = "script"
	ErrorParam        = "error"
	ScriptEFB         = "efb"
	ScriptRoutePlugin = "route-plugin"
)

// ErrorNote starts a line of NotesParam that is an error of the script's
// own, as it says to the pilot only that there was one, e.g. "G1000
// error": see logScriptError.
const ErrorNote = "error: "

// MaxScriptError is how many bytes of a script's error are logged, and
// maxScriptErrors how many errors at most within setupLogWindow, of each
// client: a script sends each once, but any MSFS package could send
// others.
const (
	MaxScriptError  = 600
	maxScriptErrors = 30
)

// serveScriptError logs that a script of the sim's didn't start, see
// ScriptErrorPath, once until it tells another reason, and answers 204:
// 403 to a request of another origin, also without one, e.g. a web page's
// image's, which could fill the log.
func (s *Server) serveScriptError(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")

	if r.Method != http.MethodGet {
		w.Header().Set("Allow", http.MethodGet)
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)

		return
	}

	if !s.allowOrigin(w, r.Header.Get("Origin"), simOnly, proofExposed) {
		http.Error(w, "forbidden", http.StatusForbidden)

		return
	}

	query := r.URL.Query()

	script, told := "the route plugin", &s.once.pluginStart
	if query.Get(ScriptParam) == ScriptEFB {
		script, told = "the EFB app", &s.once.efbStart
	}

	why := s.scriptError(query.Get(ErrorParam))

	logIt, until := s.once.changed(told, why, time.Now())
	if logIt {
		s.log.Printf("route: %s didn't start in MSFS: %s", script, why)
	}

	s.logCapped("why "+script+" didn't start", maxSetupStates, until)
	w.WriteHeader(http.StatusNoContent)
}

// logScriptError logs text, an error of client's script, see ErrorNote,
// of the first maxScriptErrors within setupLogWindow, apart from its
// other notes, and once that those past them aren't.
func (s *Server) logScriptError(client, text string) {
	text = s.scriptError(text)
	if text == "" {
		return
	}

	logIt, until := s.once.noteTaken(client+"'s errors", time.Now(), maxScriptErrors)
	if logIt {
		s.log.Printf("route: %s's error: %s", client, text)
	}

	if !until.IsZero() {
		s.log.Printf("route: %s sent %d errors within an hour: not logged again until %s",
			client, maxScriptErrors, until.Format("15:04:05"))
	}
}

// What an error's text may hold that the log, which pilots send along with
// a report, must not: the user's name, in the path of a folder of theirs,
// up to the next slash or else the text's end, as a name may have spaces,
// and what a URL asks, which may name a key or the SimBrief user.
var (
	userFolder = regexp.MustCompile(`(?i)([\\/](?:users|home)[\\/]+)[^\\/"<>|:*?]+`)
	urlQuery   = regexp.MustCompile(`(?i)([a-z][a-z0-9+.-]*://[^\s?#]*)[?#]\S*`)
)

// redacted stands in the log for what is left out of it, as an openAIP
// key's text does.
const redacted = "[redacted]"

// scriptError is an error's text of a script, for the log: one line, see
// lineOf, of MaxScriptError bytes at most, without the token, the user's
// name in a path, and what a URL asks.
func (s *Server) scriptError(text string) string {
	if s.cfg.Token != "" {
		text = strings.ReplaceAll(text, s.cfg.Token, redacted)
	}

	text = urlQuery.ReplaceAllString(text, "$1?"+redacted)
	text = userFolder.ReplaceAllString(text, "${1}"+redacted)

	return lineOf(text, MaxScriptError)
}
