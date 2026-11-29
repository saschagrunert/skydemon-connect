package main

import (
	"context"
	"errors"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/geonames"
	"github.com/saschagrunert/skydemon-connect/internal/openaip"
	"github.com/saschagrunert/skydemon-connect/internal/places"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
)

const (
	// placesFile is the file of GeoNames' places beside the exe, as in
	// the release zip: see make bundle.
	placesFile = "places.bin.gz"
	// geoNamesCache is the folder in appDir that the countries' places
	// from GeoNames are kept in.
	geoNamesCache = "geonames"
)

// placesPath is placesFile beside the exe, "" without the exe's path.
func placesPath() string {
	exe, err := os.Executable()
	if err != nil {
		return ""
	}

	return filepath.Join(filepath.Dir(exe), placesFile)
}

// townNames name the routes' towns from GeoNames: local as each route is
// read, namer once the places of the towns' countries came.
type townNames struct {
	local func([]routeserver.Point) []routeserver.Name
	namer *routeserver.Namer
}

// townNamer names the routes' towns from the places at path, and from
// those of the towns' countries, fetched from GeoNames' dumps at base and
// kept in dir, "" for none; nil without the places at path, so that the
// towns keep their numbered idents and nothing is fetched. It logs once
// which.
func townNamer(path, dir, base string, l *log.Logger) *townNames {
	if path == "" {
		l.Printf("route: town names from GeoNames off: the exe's folder isn't known")

		return nil
	}

	p, err := places.Load(path)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		l.Printf("route: town names from GeoNames off: no %s", path)

		return nil
	case err != nil:
		l.Printf("route: town names from GeoNames off: %v", err)

		return nil
	}

	cache := ""
	if dir != "" {
		cache = filepath.Join(dir, geoNamesCache)
	}

	l.Printf("route: town names from GeoNames on: %d places of %s of %s, "+
		"downloaded with SHA-256 %s, from %s; the places of the towns' countries are "+
		"fetched from GeoNames as needed, by their codes", p.Len(), p.Source, p.Date, p.SHA256, path)

	kept := geonames.NewCache(cache)
	kept.Prune()

	t := &towns{
		namer: geonames.NewNamer(p, geonames.New(base, "SkyDemonConnect/"+version), kept, l),
		log:   l, mu: sync.Mutex{}, last: nil,
	}

	return &townNames{
		local: func(points []routeserver.Point) []routeserver.Name {
			return t.names(t.namer.Local(townPoints(points)))
		},
		namer: &routeserver.Namer{
			Names: func(app, ctx context.Context, points []routeserver.Point) (
				[]routeserver.Name, time.Duration,
			) {
				found, wait := t.namer.Names(app, ctx, townPoints(points))

				return t.names(found), wait
			},
			Kept: func(points []routeserver.Point) []routeserver.Name {
				return t.names(t.namer.Kept(townPoints(points)))
			},
		},
	}
}

// townPoints are a route's points as GeoNames names them.
func townPoints(points []routeserver.Point) []geonames.Point {
	out := make([]geonames.Point, 0, len(points))
	for _, p := range points {
		out = append(out, geonames.Point{Lat: p.Lat, Lon: p.Lon, Type: p.Type})
	}

	return out
}

// towns names a route's towns by GeoNames' places, see geonames.Namer.
type towns struct {
	namer *geonames.Namer
	log   *log.Logger

	mu sync.Mutex
	// last are the names logged last.
	last []routeserver.Name
}

// names are the names of found: GeoNames' name, cleaned as openAIP's,
// and an ident made of it as of openAIP's, without a code, as it isn't
// one; empty for a point without. The points named are logged, unless
// they are those logged last.
func (t *towns) names(found []geonames.Town) []routeserver.Name {
	names := make([]routeserver.Name, len(found))

	for i, town := range found {
		if name := openaip.CleanName(town.Name); name != "" {
			names[i] = routeserver.Name{
				Name: name, Ident: openaip.Ident(name), Code: "", From: routeserver.FromGeoNames,
			}
		}
	}

	t.mu.Lock()
	same := slices.Equal(names, t.last)
	t.last = names
	t.mu.Unlock()

	if !same {
		t.logNames(names, found)
	}

	return names
}

// logNames logs the towns named, how far GeoNames' place was and of
// which list, and how many.
func (t *towns) logNames(names []routeserver.Name, found []geonames.Town) {
	named := 0

	for i, name := range names {
		if name.Name == "" {
			continue
		}

		named++

		t.log.Printf("route: point %d (Town) is GeoNames' %q, %.0f m away, of %s",
			i+1, name.Name, found[i].M, found[i].From)
	}

	if named > 0 {
		t.log.Printf("route: names of %d of %d points from GeoNames (geonames.org)",
			named, len(names))
	}
}
