package routeserver

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/routeserver/pace"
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
// plan imported before, see AnswerPath. Opens says that SkyDemon can open
// the plan saved, see OpenPath. Procedures is Text's line of the SID and the
// STAR, "" for none, which the page leaves out, as it has them with the
// route: an older EFB app, which MSFS runs until its next start after an
// update, doesn't, and shows Text whole.
type Imported struct {
	Text       string `json:"text"`
	Procedures string `json:"procedures,omitempty"`
	Ask        string `json:"ask,omitempty"`
	Warns      bool   `json:"warns,omitempty"`
	Opens      bool   `json:"opens,omitempty"`
}

// OpenPath is where the EFB app's POST, with FileHeader and without a
// body, opens the plan imported last in SkyDemon on the PC, and nothing
// else, as it takes no file's name. The answer is Imported's JSON, Text
// alone, or why not as text.
const OpenPath = "/simbrief-open"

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
	// openEvery is how often the plan is opened in SkyDemon at most, and
	// opensPerHour how many times in an hour: any MSFS package can send the
	// request, which takes the focus from MSFS.
	openEvery    = 5 * time.Second
	opensPerHour = 20
)

// ErrTooManyOpens is why no plan was opened once opensPerHour were in the
// last hour.
var ErrTooManyOpens = errors.New(
	"SkyDemon was opened too often in the last hour: open the plan there yourself")

// errTooManyImports: importsPerHour were asked for in the last hour; one
// asked for within importEvery of the last is pace.ErrTooSoon.
var errTooManyImports = errors.New("too many imports asked for in the last hour")

// tooManyImportsText is what a pilot is told of errTooManyImports, with
// importsPerHour and when the next is imported: the time, as the EFB app
// shows the text until the next tap.
const tooManyImportsText = "no more than %d imports an hour from the EFB app: tap again after %s, " +
	"or click Import latest SimBrief plan in the tray menu on the PC now"

// importPlan imports for a POST with FileHeader, see runImport.
func (s *Server) importPlan(w http.ResponseWriter, r *http.Request) {
	s.runImport(w, r, &s.imports, importEvery, importsPerHour, errTooManyImports, s.cfg.Importer)
}

// openPlan opens the plan for a POST with FileHeader, see OpenPath and
// runImport.
func (s *Server) openPlan(w http.ResponseWriter, r *http.Request) {
	s.runImport(w, r, &s.opens, openEvery, opensPerHour, ErrTooManyOpens, s.cfg.OpenPlan)
}

// runImport answers a POST with FileHeader with what run, an import, the
// answer to its question or its plan's opening, did, as JSON, or why not
// as text: within every of the last, or beyond perHour an hour, 429, with
// tooMany; while the app stops, 503; run's error, see importFailed. asked
// counts only those that ran, not one refused as another import runs or
// the app stops.
func (s *Server) runImport(
	w http.ResponseWriter, r *http.Request,
	asked *pace.Limiter, every time.Duration, perHour int, tooMany error,
	run func(ctx context.Context) (Imported, error),
) {
	// SimBrief, or the file written, may take a while, within ImportWait.
	noWriteTimeout(w)

	if s.stopping.Load() {
		http.Error(w, ErrStopping.Error(), http.StatusServiceUnavailable)

		return
	}

	started, err := asked.Start(every, perHour, tooMany)
	if err != nil {
		text := err.Error()
		if errors.Is(err, errTooManyImports) {
			text = fmt.Sprintf(tooManyImportsText, perHour, asked.Again().Format("15:04Z"))
		}

		http.Error(w, text, http.StatusTooManyRequests)

		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), ImportWait)
	defer cancel()

	done, err := run(ctx)

	// One refused, as another import runs or the app stops, isn't counted,
	// as an aircraft asked for while another is made isn't: it asked
	// SimBrief nothing, nor wrote a file. One that failed is, also
	// before SimBrief was asked, e.g. with no user set up: its text says
	// what to do first.
	if errors.Is(err, ErrImporting) || errors.Is(err, ErrStopping) {
		asked.Undo(started)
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
// AnswerPath and runImport: AskParam not an ID or ReplaceParam not 1 or
// 0, 400.
func (s *Server) answerPlan(w http.ResponseWriter, r *http.Request) {
	ask, replace, why := answerOf(r.URL.Query())
	if why != "" {
		http.Error(w, why, http.StatusBadRequest)

		return
	}

	s.runImport(w, r, &s.answers, answerEvery, answersPerHour, ErrTooManyAnswers,
		func(ctx context.Context) (Imported, error) { return s.cfg.Answer(ctx, ask, replace) })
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
