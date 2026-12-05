package routeserver

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"sync"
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
// SimBrief user set up, ErrImporting while another import runs, the
// tray's or the EFB app's, or ErrStopping. Neither names a folder by a
// full path, which holds the Windows user name: the answer goes to the
// plugins of any package.
type Importer func(ctx context.Context) (string, error)

// Imported is the answer to an import that saved a plan: Text says
// which file, as the tray does.
type Imported struct {
	Text string `json:"text"`
}

// Why a plan wasn't imported.
var (
	// ErrImporting: another import runs, the tray's or the EFB app's.
	ErrImporting = errors.New("your latest SimBrief plan is being imported")
	// ErrTooManyImports: importsPerHour were asked for in the last hour;
	// one asked for within importEvery of the last is ErrTooSoon.
	ErrTooManyImports = errors.New(
		"too many imports asked for in the last hour: try again later")
)

const (
	// importEvery is how often an import is asked for at most, and
	// importsPerHour how many in an hour: any MSFS package can send the
	// request, which asks SimBrief and writes a file into SkyDemon's
	// Routes folder; a pilot taps far less.
	importEvery    = 5 * time.Second
	importsPerHour = 20
)

// importPlan imports for a POST with FileHeader, and answers what it did
// as JSON, or why not as text: within importEvery of the last asked for,
// beyond importsPerHour, or while another import runs, 429; while the app
// stops, 503; the importer's error, 500.
func (s *Server) importPlan(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get(FileHeader) != "1" {
		http.Error(w, "forbidden", http.StatusForbidden)

		return
	}

	// No write timeout: SimBrief may take a while, within ImportWait. A
	// ResponseRecorder has none to lift.
	_ = http.NewResponseController(w).SetWriteDeadline(time.Time{})

	if s.stopping.Load() {
		http.Error(w, ErrStopping.Error(), http.StatusServiceUnavailable)

		return
	}

	err := s.imports.start()
	if err != nil {
		http.Error(w, err.Error(), http.StatusTooManyRequests)

		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), ImportWait)
	defer cancel()

	text, err := s.importer(ctx)

	switch {
	case errors.Is(err, ErrImporting):
		http.Error(w, ErrImporting.Error(), http.StatusTooManyRequests)

		return
	case errors.Is(err, ErrStopping):
		http.Error(w, ErrStopping.Error(), http.StatusServiceUnavailable)

		return
	case err != nil:
		http.Error(w, err.Error(), http.StatusInternalServerError)

		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Content-Type-Options", "nosniff")

	err = json.NewEncoder(w).Encode(Imported{Text: text})
	if err != nil {
		s.log.Printf("route: import: send: %v", err)
	}
}

// importLimiter lets an import be asked for once per importEvery and
// importsPerHour per hour at most; the importer runs one at a time
// itself, also with the tray's.
type importLimiter struct {
	mu sync.Mutex
	// asked is when the last importsPerHour were asked for.
	asked []time.Time
}

// start notes that an import is asked for: ErrTooSoon within importEvery
// of the last, ErrTooManyImports after importsPerHour in the last hour.
func (l *importLimiter) start() error {
	l.mu.Lock()
	defer l.mu.Unlock()

	now := time.Now()

	for len(l.asked) > 0 && now.Sub(l.asked[0]) >= time.Hour {
		l.asked = l.asked[1:]
	}

	switch {
	case len(l.asked) > 0 && now.Sub(l.asked[len(l.asked)-1]) < importEvery:
		return ErrTooSoon
	case len(l.asked) >= importsPerHour:
		return ErrTooManyImports
	}

	l.asked = append(l.asked, now)

	return nil
}
