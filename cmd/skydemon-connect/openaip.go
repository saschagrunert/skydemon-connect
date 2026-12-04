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

	"github.com/saschagrunert/skydemon-connect/internal/openaip"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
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

// openAIPKey is the openAIP API key, from the environment variable, else
// from the first line of the file in dir that isn't blank, and where it
// came from; "" for none. A file
// that can't be read, or doesn't hold a key, is an error.
func openAIPKey(dir string, getenv func(string) string) (string, string, error) {
	if key := strings.TrimSpace(getenv(openAIPKeyEnv)); key != "" {
		if !validKey(key) {
			return "", openAIPKeyEnv, errBadKey
		}

		return key, openAIPKeyEnv, nil
	}

	if dir == "" {
		return "", "", nil
	}

	path := filepath.Join(dir, openAIPKeyFile)

	text, err := readAppFile(path)

	switch {
	case errors.Is(err, os.ErrNotExist):
		return "", "", nil
	case err != nil:
		return "", path, err
	}

	// The first line, as the Settings item shows it: a note below it,
	// e.g. where the key came from, stays out.
	key := firstLine(text)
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
// in dir; nil without a key, so that nothing is asked. It prunes what is
// kept either way, and logs once which, never the key. A key openAIP
// refuses is told to notices, once for the namer, nil for none to tell.
func openAIPNamer(
	dir string,
	getenv func(string) string,
	airports func() []position.Airport,
	notices *balloonSlot,
	l *log.Logger,
) *openaip.Namer {
	cache := ""
	if dir != "" {
		cache = filepath.Join(dir, openAIPCache)
	}

	// Pruned also without a key, e.g. one removed: the answers kept
	// would stay for good else.
	kept := openaip.NewCache(cache)
	kept.Prune()

	key, from, err := openAIPKey(dir, getenv)

	switch {
	case err != nil:
		l.Printf("route: names from openAIP off: %s: %v", from, err)

		return nil
	case key == "":
		where := openAIPKeyEnv
		if dir != "" {
			where += " or " + filepath.Join(dir, openAIPKeyFile)
		}

		l.Printf("route: names from openAIP off: no API key in %s", where)

		return nil
	}

	l.Printf("route: names from openAIP on, with the API key from %s; "+
		"the routes' countries are asked of openAIP", from)

	client := openaip.New(key, userAgent())
	client.SetRefused(refusedOnce(key, notices))

	return openaip.NewNamer(client, kept, airports, l)
}

// refusedOnce tells notices that openAIP refused key, the first time it is
// called only: a namer's client is refused at most once an hour, and its
// balloon would say nothing new. A namer made anew, as the key is saved
// again, tells it again.
func refusedOnce(key string, notices *balloonSlot) func() {
	var once sync.Once

	return func() {
		once.Do(func() { notices.add(openAIPRefused(key)) })
	}
}

// openAIPRefused is the balloon that tells that openAIP refused key:
// otherwise only the log would, and the points would keep their names.
func openAIPRefused(key string) *tray.Balloon {
	return warningBalloon("openAIP refused the API key, " + maskKey(key) + ": the routes' " +
		"points don't get openAIP's names. Check the key in Settings → openAIP key… in " +
		"the tray menu.")
}

// keyRecheck is how long after naming a route without an openAIP key
// liveOpenAIP names it again: a key saved meanwhile names it then.
const keyRecheck = 10 * time.Second

// liveOpenAIP names the routes' points from openAIP with the key saved
// now: one saved, changed or removed in the Settings, which count
// changes, applies from the next naming on, without a restart, as the
// SimBrief user does. Without a key it names nothing, and the route
// again after keyRecheck.
type liveOpenAIP struct {
	// makeNamer makes the namer of the key saved, nil without one, see
	// openAIPNamer.
	makeNamer func() *openaip.Namer
	changes   *atomic.Uint64

	mu sync.Mutex
	// namer is makeNamer's of the key as changes was seen, nil without
	// one.
	namer *openaip.Namer
	seen  uint64
}

// newLiveOpenAIP is the namer of the key saved now, made by makeNamer,
// made anew as changes counts up; nil changes never do.
func newLiveOpenAIP(makeNamer func() *openaip.Namer, changes *atomic.Uint64) *liveOpenAIP {
	if changes == nil {
		changes = new(atomic.Uint64)
	}

	n := &liveOpenAIP{makeNamer: makeNamer, changes: changes}
	n.seen = n.changes.Load()
	n.namer = makeNamer()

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

	if seen != n.seen {
		n.seen, n.namer = seen, n.makeNamer()
	}

	return n.namer
}

// airportsOf are the sim's airports the forms keep, nil without.
func airportsOf(v *forms) func() []position.Airport {
	if v == nil {
		return nil
	}

	return v.currentAirports
}
