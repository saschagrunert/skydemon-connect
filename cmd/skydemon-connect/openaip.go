package main

import (
	"context"
	"errors"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/notice"
	"github.com/saschagrunert/skydemon-connect/internal/openaip"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

const (
	// openAIPKeyEnv and openAIPKeyFile hold the user's openAIP API key,
	// the file in appDir. There is no flag for it: Start with MSFS writes
	// flags into exe.xml and its backups, in plain text, and they show
	// on the command line.
	openAIPKeyEnv  = "OPENAIP_API_KEY"
	openAIPKeyFile = "openaip-key.txt"
	// openAIPCache is the folder in appDir that openAIP's answers are kept
	// in.
	openAIPCache = "openaip"
	// maxKey is far longer than openAIP's keys.
	maxKey = 256
)

var errBadKey = errors.New("not an API key: one line of letters, digits and punctuation")

// openAIPEnvKey is the openAIP API key in the environment variable,
// trimmed: "" for none, also for one of only spaces, e.g. one "cleared"
// by setx, so that the key file is used then.
func openAIPEnvKey(getenv func(string) string) string {
	return strings.TrimSpace(getenv(openAIPKeyEnv))
}

// openAIPKey is the openAIP API key, from the environment variable, else
// from the first line of the file in dir that isn't blank, and where it
// came from; "" for none. A file
// that can't be read, or doesn't hold a key, is an error.
func openAIPKey(dir string, getenv func(string) string) (string, string, error) {
	if key := openAIPEnvKey(getenv); key != "" {
		if !validKey(key) {
			return "", openAIPKeyEnv, errBadKey
		}

		return key, openAIPKeyEnv, nil
	}

	if dir == "" {
		return "", "", nil
	}

	path := filepath.Join(dir, openAIPKeyFile)

	text, err := userfolders.ReadAppFile(path)

	switch {
	case errors.Is(err, os.ErrNotExist):
		return "", "", nil
	case err != nil:
		return "", path, err
	}

	// The first line, as the Settings item shows it: a note below it,
	// e.g. where the key came from, stays out.
	key := userfolders.FirstLine(text)
	if key == "" {
		return "", "", nil
	}

	if !validKey(key) {
		return "", path, errBadKey
	}

	return key, path, nil
}

// validKey reports whether key can be one: printable ASCII without
// spaces, which an HTTP header can carry.
func validKey(key string) bool {
	return len(key) <= maxKey && strings.IndexFunc(key, func(r rune) bool {
		return r <= ' ' || r > '~'
	}) < 0
}

// openAIPNamer names the routes' points from openAIP with the user's key,
// by their countries, told by the sim's airports, and keeps what it got
// in dir; nil without a key, so that nothing is asked, and whether to
// try again: a key file that couldn't be read, e.g. as a virus scanner
// held it, may be read later. It prunes what is kept either way, and
// logs which, never the key: each call, so once per retry too. A key
// openAIP refuses is told to notices, once for the namer, nil for none
// to tell, as is one that isn't a key, see errBadKey, once for each
// call: only a change of the key, or a retry, calls it again. Each call
// drops what was told of the key before, if not shown yet, and the
// namer's refusal is told only while same, nil for always, reports the
// key unchanged since, see sameKey.
func openAIPNamer(
	dir string,
	getenv func(string) string,
	airports func() []position.Airport,
	notices *notice.Hub,
	same func() bool,
	l *log.Logger,
) (*openaip.Namer, bool) {
	cache := ""
	if dir != "" {
		cache = filepath.Join(dir, openAIPCache)
	}

	// Pruned also without a key, e.g. one removed: the answers kept
	// would stay for good else.
	kept := openaip.NewCache(cache)
	kept.Prune()

	key, from, err := openAIPKey(dir, getenv)

	notices.Forget(openAIPNotice)

	switch {
	case errors.Is(err, errBadKey):
		l.Printf("route: names from openAIP off: %s: %v", from, err)
		notices.Add(openAIPBadKey(from))

		return nil, false
	case err != nil:
		l.Printf("route: names from openAIP off: %s: %v", from, err)

		return nil, true
	case key == "":
		where := openAIPKeyEnv
		if dir != "" {
			where += " or " + filepath.Join(dir, openAIPKeyFile)
		}

		l.Printf("route: names from openAIP off: no API key in %s", where)

		return nil, false
	}

	l.Printf("route: names from openAIP on, with the API key from %s; "+
		"the routes' countries are asked of openAIP", from)

	if same == nil {
		same = func() bool { return true }
	}

	client := openaip.New(key, userAgent())
	client.SetRefused(refusedOnce(key, notices, same))

	return openaip.NewNamer(client, kept, airports, l), false
}

// sameKey reports, as asked later, whether the openAIP key is unchanged
// in the Settings since now, as changes counts them; nil changes never
// do. It reads nothing: openAIP's client asks it with its lock held.
func sameKey(changes *atomic.Uint64) func() bool {
	if changes == nil {
		return func() bool { return true }
	}

	at := changes.Load()

	return func() bool { return changes.Load() == at }
}

// refusedOnce tells notices that openAIP refused key, the first time it is
// called only: a namer's client is refused at most once an hour, and its
// balloon would say nothing new. A namer made anew, as the key is saved
// again, tells it again. Nothing is told once still reports the key
// changed since, e.g. of a naming that started before: the warning would
// be of the old key, in place of what is told of the new one.
func refusedOnce(key string, notices *notice.Hub, still func() bool) func() {
	var once sync.Once

	return func() {
		once.Do(func() {
			if still() {
				notices.Add(openAIPRefused(key))
			}
		})
	}
}

// openAIPNotice is the key of the notices of the openAIP key, see
// notice.Notice.Key: each is of this run's key only, see notice.ThisRun.
const openAIPNotice = "openaip"

// openAIPRefused is the notice that tells that openAIP refused key:
// otherwise only the log would, and the points would keep their names.
func openAIPRefused(key string) *notice.Notice {
	return notice.RunWarning(openAIPNotice, "openAIP refused the API key, "+maskKey(key)+": the "+
		"routes' points don't get openAIP's names. Check the key in Settings… in the tray menu.")
}

// openAIPBadKey is the notice that tells that from, the key file or
// openAIPKeyEnv, holds no API key, see errBadKey, with where to fix it:
// the variable goes before the key of the Settings.
func openAIPBadKey(from string) *notice.Notice {
	fix := "Check the key in Settings… in the tray menu."
	if from == openAIPKeyEnv {
		fix = "Fix or remove the variable: it goes before the key in Settings… in the " +
			"tray menu."
	}

	return notice.RunWarning(openAIPNotice, "The openAIP key in "+from+" isn't an API key: the "+
		"routes' points don't get openAIP's names. "+fix)
}

const (
	// keyRecheck is how long after naming a route without an openAIP key
	// liveOpenAIP names it again: a key saved meanwhile names it then.
	keyRecheck = 10 * time.Second
	// keyRetry is how long after a key file that couldn't be read
	// liveOpenAIP reads it again, doubled after each failure up to
	// keyRetryMax.
	keyRetry    = time.Minute
	keyRetryMax = time.Hour
)

// liveOpenAIP names the routes' points from openAIP with the key saved
// now: one saved, changed or removed in the Settings, which count
// changes, applies from the next naming on, without a restart, as the
// SimBrief user does. Without a key it names nothing, and the route
// again after keyRecheck; a key file that couldn't be read is read again
// after keyRetry, see openAIPNamer.
type liveOpenAIP struct {
	// makeNamer makes the namer of the key saved, nil without one, see
	// openAIPNamer.
	makeNamer func() (*openaip.Namer, bool)
	changes   *atomic.Uint64

	mu sync.Mutex
	// namer is makeNamer's of the key as changes was seen, nil without
	// one; retryAt, if not zero, when to make it again, as the key file
	// couldn't be read, retryWait after the failure before.
	namer     *openaip.Namer
	seen      uint64
	retryAt   time.Time
	retryWait time.Duration
}

// newLiveOpenAIP is the namer of the key saved now, made by makeNamer,
// made anew as changes counts up; nil changes never do.
func newLiveOpenAIP(makeNamer func() (*openaip.Namer, bool), changes *atomic.Uint64) *liveOpenAIP {
	if changes == nil {
		changes = new(atomic.Uint64)
	}

	n := &liveOpenAIP{makeNamer: makeNamer, changes: changes}
	n.seen = n.changes.Load()
	n.make(true)

	return n
}

// Names is the openAIP namer's, see openaip.Namer.Names; without a key,
// none, asked again after keyRecheck.
func (n *liveOpenAIP) Names(
	app, ctx context.Context,
	points []route.Point,
) ([]route.Name, time.Duration) {
	namer := n.current()
	if namer == nil {
		return nil, keyRecheck
	}

	return namer.Names(app, ctx, points)
}

// Kept is the openAIP namer's, none without a key.
func (n *liveOpenAIP) Kept(points []route.Point) []route.Name {
	if namer := n.current(); namer != nil {
		return namer.Kept(points)
	}

	return nil
}

var _ route.Peeker = (*liveOpenAIP)(nil)

// Peek is the openAIP namer's, none without a key.
func (n *liveOpenAIP) Peek(points []route.Point) []route.Name {
	if namer := n.current(); namer != nil {
		return namer.Peek(points)
	}

	return nil
}

// errNoOpenAIPKey is why there is no FIS of openAIP's without a key.
var errNoOpenAIPKey = errors.New("no openAIP API key, see Settings… in the tray menu")

// FIS is the openAIP namer's, see openaip.Namer.FIS, as the route server
// answers it, see routeserver.Config.FIS; without a key, none, with
// errNoOpenAIPKey.
func (n *liveOpenAIP) FIS(
	app, ctx context.Context,
	lat, lon float64,
	icao string,
) (routeserver.FISAnswer, error) {
	namer := n.current()
	if namer == nil {
		return routeserver.FISAnswer{}, errNoOpenAIPKey
	}

	fis, err := namer.FIS(app, ctx, lat, lon, icao)
	if err != nil {
		return routeserver.FISAnswer{}, err
	}

	return routeserver.FISAnswer{MHz: fis.MHz, Name: fis.Station, Sector: fis.Sector}, nil
}

// FISAloft is FIS of an aircraft in flight, see openaip.Namer.FISAloft
// and routeserver.Config.FISAloft.
func (n *liveOpenAIP) FISAloft(
	app, ctx context.Context,
	lat, lon, altFt float64,
) (routeserver.FISAnswer, error) {
	namer := n.current()
	if namer == nil {
		return routeserver.FISAnswer{}, errNoOpenAIPKey
	}

	fis, err := namer.FISAloft(app, ctx, lat, lon, altFt)
	if err != nil {
		return routeserver.FISAnswer{}, err
	}

	return routeserver.FISAnswer{
		MHz: fis.MHz, Name: fis.Station, Sector: fis.Sector,
		EdgeNM: fis.EdgeNM, LimitFt: fis.LimitFt,
	}, nil
}

// Near is the openAIP namer's, nothing without a key.
func (n *liveOpenAIP) Near(points []route.Point) []string {
	if namer := n.current(); namer != nil {
		return namer.Near(points)
	}

	return nil
}

// current is the namer of the key saved now, nil without one.
func (n *liveOpenAIP) current() *openaip.Namer {
	seen := n.changes.Load()

	n.mu.Lock()
	defer n.mu.Unlock()

	switch {
	case seen != n.seen:
		n.seen = seen
		n.make(true)
	case !n.retryAt.IsZero() && !time.Now().Before(n.retryAt):
		n.make(false)
	}

	return n.namer
}

// make makes the namer, with n.mu held, or as n is made: where the key
// file couldn't be read, again after keyRetry, fresh, else after twice
// the wait before, up to keyRetryMax.
func (n *liveOpenAIP) make(fresh bool) {
	namer, retry := n.makeNamer()
	n.namer = namer

	switch {
	case !retry:
		n.retryAt, n.retryWait = time.Time{}, 0

		return
	case fresh || n.retryWait == 0:
		n.retryWait = keyRetry
	default:
		n.retryWait = min(n.retryWait+n.retryWait, keyRetryMax)
	}

	n.retryAt = time.Now().Add(n.retryWait)
}

// airportsOf are the sim's airports s keeps, nil without.
func airportsOf(s *airportStore) func() []position.Airport {
	if s == nil {
		return nil
	}

	return s.current
}
