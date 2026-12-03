package main

import (
	"errors"
	"log"
	"os"
	"path/filepath"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/openaip"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/route"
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
// kept either way, and logs once which, never the key.
func openAIPNamer(
	dir string,
	getenv func(string) string,
	airports func() []position.Airport,
	l *log.Logger,
) *route.Namer {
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

	n := openaip.NewNamer(openaip.New(key, userAgent()), kept, airports, l)

	return &route.Namer{Names: n.Names, Kept: n.Kept, Near: n.Near}
}

// airportsOf are the sim's airports the forms keep, nil without.
func airportsOf(v *forms) func() []position.Airport {
	if v == nil {
		return nil
	}

	return v.currentAirports
}
