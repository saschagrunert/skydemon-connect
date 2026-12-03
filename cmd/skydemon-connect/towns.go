package main

import (
	"errors"
	"io/fs"
	"log"
	"os"
	"path/filepath"

	"github.com/saschagrunert/skydemon-connect/internal/geonames"
	"github.com/saschagrunert/skydemon-connect/internal/places"
	"github.com/saschagrunert/skydemon-connect/internal/route"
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
	local func([]route.Point) []route.Name
	namer *route.Namer
}

// townNamer names the routes' towns from the places at path, and from
// those of the towns' countries, fetched from GeoNames' dumps at base and
// kept in dir, "" for none; nil without the places at path, so that the
// towns keep their numbered idents and nothing is fetched. It prunes what
// is kept in dir either way, and logs once which.
func townNamer(path, dir, base string, l *log.Logger) *townNames {
	cache := ""
	if dir != "" {
		cache = filepath.Join(dir, geoNamesCache)
	}

	// Pruned also without the places, e.g. of an exe copied alone: the
	// countries' kept would stay for good else.
	kept := geonames.NewCache(cache)
	kept.Prune()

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
		"downloaded with SHA-256 %s, from %s; the places of the towns' countries are "+
		"fetched from GeoNames as needed, by their codes", p.Len(), p.Source, p.Date, p.SHA256, path)

	n := geonames.NewNamer(p, geonames.New(base, userAgent()), kept, l)

	return &townNames{local: n.Local, namer: &route.Namer{Names: n.Names, Kept: n.Kept, Near: nil}}
}
