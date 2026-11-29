package main

import (
	"context"
	"errors"
	"log"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/openaip"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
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
	// maxKeyFile is far more than a key.
	maxKeyFile = 4096
	// maxKey is far longer than openAIP's keys.
	maxKey = 256
)

var errBadKey = errors.New("not an API key: one line of letters, digits and punctuation")

// appDir is SkyDemonConnect's folder in %LOCALAPPDATA%, "" without one.
func appDir() string {
	dir, err := os.UserCacheDir()
	if err != nil {
		return ""
	}

	return filepath.Join(dir, "SkyDemonConnect")
}

// openAIPKey is the openAIP API key, from the environment variable, else
// from the file in dir, and where it came from; "" for none. A file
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

	f, err := os.Open(path)
	if errors.Is(err, os.ErrNotExist) {
		return "", "", nil
	}

	if err != nil {
		return "", path, err
	}

	defer func() { _ = f.Close() }()

	b, err := fileio.ReadAtMost(f, maxKeyFile)
	if err != nil {
		return "", path, err
	}

	// Notepad may save a byte order mark; an empty file is no key.
	key := strings.TrimSpace(strings.TrimPrefix(string(b), "\uFEFF"))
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
// in dir; nil without a key, so that nothing is asked. It logs once
// which, never the key.
func openAIPNamer(
	dir string,
	getenv func(string) string,
	airports func() []position.Airport,
	l *log.Logger,
) *routeserver.Namer {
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

	cache := ""
	if dir != "" {
		cache = filepath.Join(dir, openAIPCache)
	}

	l.Printf("route: names from openAIP on, with the API key from %s; "+
		"the routes' countries are asked of openAIP", from)

	kept := openaip.NewCache(cache)
	kept.Prune()

	n := openaip.NewNamer(openaip.New(key, "SkyDemonConnect/"+version), kept, airports, l)

	return &routeserver.Namer{
		Names: func(app, ctx context.Context, points []routeserver.Point) (
			[]routeserver.Name, time.Duration,
		) {
			names, wait := n.Names(app, ctx, pointsOf(points))

			return namesOf(names), wait
		},
		Kept: func(points []routeserver.Point) []routeserver.Name {
			return namesOf(n.Kept(pointsOf(points)))
		},
	}
}

// pointsOf are a route's points as openAIP names them.
func pointsOf(points []routeserver.Point) []openaip.Point {
	out := make([]openaip.Point, 0, len(points))
	for _, p := range points {
		out = append(out, openaip.Point{Lat: p.Lat, Lon: p.Lon, Type: p.Type})
	}

	return out
}

// namesOf are openAIP's names as the route server takes them.
func namesOf(names []openaip.Name) []routeserver.Name {
	out := make([]routeserver.Name, 0, len(names))
	for _, name := range names {
		from := ""
		if name.Name != "" {
			from = routeserver.FromOpenAIP
		}

		out = append(out, routeserver.Name{
			Name: name.Name, Ident: name.Ident, Code: name.Code, From: from,
		})
	}

	return out
}

// airportsOf are the sim's airports the forms keep, nil without.
func airportsOf(v *forms) func() []position.Airport {
	if v == nil {
		return nil
	}

	return v.currentAirports
}
