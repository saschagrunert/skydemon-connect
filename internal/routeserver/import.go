package routeserver

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"time"
)

// ImportPath is where the EFB app's POST, with FileHeader and without a
// body, imports the pilot's latest SimBrief plan into SkyDemon's routes,
// as the tray's Import latest SimBrief plan does. The answer is
// Imported's JSON, or why not as text.
const ImportPath = "/simbrief-import"

// ImportWait bounds an import, SimBrief's answer and the file written:
// the EFB app waits longer, as contract_internal_test.go checks.
const ImportWait = time.Minute

// Importer imports the pilot's latest SimBrief plan into SkyDemon's routes
// within ctx, and says what it did, e.g. which file it saved, as the tray
// tells it: an error is why not, as the tray tells it too, e.g. no
// SimBrief user set up, ErrImporting while another import runs, the tray's
// or the EFB app's, or ErrStopping. Neither names a folder by a full
// path, which holds the Windows user name: the answer goes to the
// plugins of any package.
type Importer func(ctx context.Context) (Imported, error)

// Imported is the answer to an import: Text says which file it saved, as
// the tray does, on lines of their own, first, with Warns, that it may
// not be the plan wanted, then what was saved; or, with Ask, the ID of the
// question it asks instead, whether to replace the pilot's changes to the
// plan imported before, see AnswerPath.
type Imported struct {
	Text  string `json:"text"`
	Ask   string `json:"ask,omitempty"`
	Warns bool   `json:"warns,omitempty"`
}

// AnswerPath is where the EFB app's POST, with FileHeader and without a
// body, answers the question of an import, see Imported.Ask, by its ID in
// AskParam: ReplaceParam 1 replaces the pilot's changes with SimBrief's
// plan, 0 keeps them. The answer is Imported's JSON, without Ask, or why
// not as text: ErrNoQuestion for a question no longer open, e.g. answered
// after AnswerWait.
const (
	AnswerPath   = "/simbrief-answer"
	AskParam     = "ask"
	ReplaceParam = "replace"
	// AnswerWait is how long the EFB app's question may be answered:
	// it asks for no longer, as contract_internal_test.go checks.
	AnswerWait = 2 * time.Minute
	// maxAsk is how long a question's ID is at most, in bytes.
	maxAsk = 64
)

// Answerer answers the question of an import, ask, its ID, within ctx,
// replacing the pilot's changes or not, and says what it did, as
// Importer does: ErrNoQuestion for a question no longer open,
// ErrImporting, ErrStopping, or why not as the tray tells it.
type Answerer func(ctx context.Context, ask string, replace bool) (Imported, error)

// Why a plan wasn't imported.
var (
	// ErrImporting: another import runs, the tray's or the EFB app's.
	ErrImporting = errors.New("your latest SimBrief plan is being imported")
	// ErrNoQuestion: the question answered is no longer open, e.g.
	// answered already, asked anew since, or not answered within
	// AnswerWait.
	ErrNoQuestion = errors.New(
		"the question is no longer open, so nothing is replaced: import again")
	// ErrTooManyAnswers: answersPerHour were given in the last hour.
	ErrTooManyAnswers = errors.New(
		"too many answers given in the last hour: try again later")
)

const (
	// importEvery is how often an import is asked for at most, and
	// importsPerHour how many in an hour, see errTooManyImports: any MSFS
	// package can send the request, which asks SimBrief, which bans apps
	// that poll it, and writes a file into SkyDemon's Routes folder; a
	// pilot taps less, and the tray's import isn't limited.
	importEvery    = 5 * time.Second
	importsPerHour = 6
	// answerEvery is how often a question is answered at most, and
	// answersPerHour how many in an hour: an answer asks nothing of
	// SimBrief, but any MSFS package can send the request.
	answerEvery    = time.Second
	answersPerHour = 40
)

// errTooManyImports: importsPerHour were asked for in the last hour; one
// asked for within importEvery of the last is ErrTooSoon.
var errTooManyImports = errors.New("too many imports asked for in the last hour")

// tooManyImportsText is what a pilot is told of errTooManyImports, with
// importsPerHour and when the next is imported: the time, as the EFB app
// shows the text until the next tap.
const tooManyImportsText = "no more than %d imports an hour from the EFB app: tap again after %s, " +
	"or click Import latest SimBrief plan in the tray menu on the PC now"

// importPlan imports for a POST with FileHeader, and answers what it did
// as JSON, or why not as text: within importEvery of the last asked for,
// beyond importsPerHour, or while another import runs, 429; while the app
// stops, 503; the importer's error, 500. Only imports the importer ran
// count for importEvery and importsPerHour.
func (s *Server) importPlan(w http.ResponseWriter, r *http.Request) {
	// SimBrief may take a while, within ImportWait.
	noWriteTimeout(w)

	if s.stopping.Load() {
		http.Error(w, ErrStopping.Error(), http.StatusServiceUnavailable)

		return
	}

	asked, err := s.imports.Start(importEvery, importsPerHour, errTooManyImports)
	if err != nil {
		text := err.Error()
		if errors.Is(err, errTooManyImports) {
			text = fmt.Sprintf(tooManyImportsText, importsPerHour,
				s.imports.Again().Format("15:04Z"))
		}

		http.Error(w, text, http.StatusTooManyRequests)

		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), ImportWait)
	defer cancel()

	done, err := s.cfg.Importer(ctx)

	// One the importer refused, as another runs or the app stops, isn't
	// counted, as an aircraft asked for while another is made isn't: it
	// asked SimBrief nothing, nor wrote a file. One that failed is, also
	// before SimBrief was asked, e.g. with no user set up: its text says
	// what to do first.
	if errors.Is(err, ErrImporting) || errors.Is(err, ErrStopping) {
		s.imports.Undo(asked)
	}

	if err != nil {
		importFailed(w, err)

		return
	}

	s.sendJSON(w, http.StatusOK, done, "import: send")
}

// importFailed answers err, an Importer's or an Answerer's: while
// another import runs, 429; while the app stops, 503; a question no
// longer open, 409; else 500.
func importFailed(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrImporting):
		http.Error(w, ErrImporting.Error(), http.StatusTooManyRequests)
	case errors.Is(err, ErrStopping):
		http.Error(w, ErrStopping.Error(), http.StatusServiceUnavailable)
	case errors.Is(err, ErrNoQuestion):
		http.Error(w, ErrNoQuestion.Error(), http.StatusConflict)
	default:
		http.Error(w, err.Error(), http.StatusInternalServerError)
	}
}

// answerPlan answers an import's question for a POST with FileHeader, see
// AnswerPath, and answers what it did as JSON, or why not as text, as
// importPlan does: AskParam not an ID or ReplaceParam not 1 or 0, 400;
// within answerEvery of the last, or beyond answersPerHour, 429, of
// those the answerer ran, but not refused as another import runs or the
// app stops.
func (s *Server) answerPlan(w http.ResponseWriter, r *http.Request) {
	// Replacing asks nothing of SimBrief, but writes the file within
	// ImportWait.
	noWriteTimeout(w)

	if s.stopping.Load() {
		http.Error(w, ErrStopping.Error(), http.StatusServiceUnavailable)

		return
	}

	ask, replace, why := answerOf(r.URL.Query())
	if why != "" {
		http.Error(w, why, http.StatusBadRequest)

		return
	}

	asked, err := s.answers.Start(answerEvery, answersPerHour, ErrTooManyAnswers)
	if err != nil {
		http.Error(w, err.Error(), http.StatusTooManyRequests)

		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), ImportWait)
	defer cancel()

	done, err := s.cfg.Answer(ctx, ask, replace)

	// One refused as an import runs, or the app stops, isn't counted, as
	// an import isn't: the pilot taps again.
	if errors.Is(err, ErrImporting) || errors.Is(err, ErrStopping) {
		s.answers.Undo(asked)
	}

	if err != nil {
		importFailed(w, err)

		return
	}

	s.sendJSON(w, http.StatusOK, done, "import: send")
}

// answerOf is the answer query gives, see AnswerPath: the question's ID
// and whether to replace, or why it gives none.
func answerOf(query url.Values) (string, bool, string) {
	ask := query.Get(AskParam)

	var replace bool

	switch query.Get(ReplaceParam) {
	case "1":
		replace = true
	case "0":
	default:
		return "", false, ReplaceParam + " must be 1 or 0"
	}

	if ask == "" || len(ask) > maxAsk {
		return "", false, AskParam + " must be a question's ID"
	}

	return ask, replace, ""
}
