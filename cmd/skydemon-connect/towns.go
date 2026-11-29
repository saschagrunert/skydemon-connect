package main

import (
	"errors"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"github.com/saschagrunert/skydemon-connect/internal/openaip"
	"github.com/saschagrunert/skydemon-connect/internal/places"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
)

const (
	// placesFile is the file of GeoNames' places beside the exe, as in
	// the release zip: see make bundle.
	placesFile = "places.bin.gz"
	// townM is how far GeoNames' place may be from SkyDemon's town: a
	// town's centre, which SkyDemon and GeoNames may put a few hundred
	// metres apart, but less than the next village.
	townM = 1000
)

// placesPath is placesFile beside the exe, "" without the exe's path.
func placesPath() string {
	exe, err := os.Executable()
	if err != nil {
		return ""
	}

	return filepath.Join(filepath.Dir(exe), placesFile)
}

// townNamer names the routes' towns from the places at path, nil
// without them, so that the towns keep their numbered idents. It logs
// once which.
func townNamer(path string, l *log.Logger) func([]routeserver.Point) []routeserver.Name {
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

	l.Printf("route: town names from GeoNames on: %d places of %s of %s, "+
		"downloaded with SHA-256 %s, from %s", p.Len(), p.Source, p.Date, p.SHA256, path)

	t := &towns{places: p, log: l, mu: sync.Mutex{}, last: nil}

	return t.names
}

// towns names a route's towns by the nearest of places within townM.
type towns struct {
	places *places.Places
	log    *log.Logger

	mu sync.Mutex
	// last are the names logged last.
	last []routeserver.Name
}

// names is a name for each of points, empty for all but a town with a
// place within townM: GeoNames' name, cleaned as openAIP's, and an ident
// made of it as of openAIP's, without a code, as it isn't one. The
// points named are logged, unless they are those logged last.
func (t *towns) names(points []routeserver.Point) []routeserver.Name {
	names := make([]routeserver.Name, len(points))
	dists := make([]float64, len(points))

	for i, pt := range points {
		if !strings.EqualFold(pt.Type, "Town") {
			continue
		}

		place, m, ok := t.places.Nearest(pt.Lat, pt.Lon, townM)
		if name := openaip.CleanName(place.Name); ok && name != "" {
			names[i] = routeserver.Name{
				Name: name, Ident: openaip.Ident(name), Code: "", From: routeserver.FromGeoNames,
			}
			dists[i] = m
		}
	}

	t.mu.Lock()
	same := slices.Equal(names, t.last)
	t.last = names
	t.mu.Unlock()

	if !same {
		t.logNames(names, dists)
	}

	return names
}

// logNames logs the towns named, how far GeoNames' place was, and how
// many.
func (t *towns) logNames(names []routeserver.Name, dists []float64) {
	named := 0

	for i, name := range names {
		if name.Name == "" {
			continue
		}

		named++

		t.log.Printf("route: point %d (Town) is GeoNames' %q, %.0f m away",
			i+1, name.Name, dists[i])
	}

	if named > 0 {
		t.log.Printf("route: names of %d of %d points from GeoNames (geonames.org)",
			named, len(names))
	}
}
