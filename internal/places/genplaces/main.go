// Command genplaces makes the file of places that names SkyDemon's towns,
// see package places, of GeoNames' cities500.zip, from
// download.geonames.org, for the release zip:
//
//	genplaces <cities500.zip> <places.bin.gz>
//
// It also makes a country's file of GeoNames' AT.zip and the like, as
// SkyDemonConnect does when it fetches one, see internal/geonames, e.g.
// to see its size. Of each populated place it keeps the name, made as
// openAIP's are kept, the position, the country and its kind, e.g. an
// administrative seat: GeoNames' name, else its ASCII one where only that
// makes an ident, or one with a letter, e.g. for a name in another
// script, or one that makes another ident where the name has a letter an
// ident leaves out, e.g. Ghardaia for Ɣardaia, but not one of letters
// that fold, e.g. Buehl for Bühl.
// A line that isn't a populated place, e.g. a mountain's, one without a
// position, or one of a place that is no more, is left out, and counted. Of
// cities500.zip with far fewer than it had it makes nothing, see leastOf.
package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/enough"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/geonames"
	"github.com/saschagrunert/skydemon-connect/internal/places"
)

const (
	// args is the program's name, the zip and the file.
	args      = 3
	exitUsage = 2
)

// cities is GeoNames' list of the world's places.
const cities = "cities500"

// What its places are counted as.
const (
	allPlaces   = "places"
	withCountry = "places with a country"
	seats       = "administrative seats"
)

var errNoPlaces = errors.New("no places")

func main() {
	if len(os.Args) != args {
		_, _ = fmt.Fprintln(os.Stderr, "usage: genplaces <cities500.zip> <places.bin.gz>")

		os.Exit(exitUsage)
	}

	made, err := run(os.Args[1], os.Args[2], leastOf(nameOf(os.Args[1])))
	if err != nil {
		_, _ = fmt.Fprintln(os.Stderr, "genplaces:", err)

		os.Exit(1)
	}

	_, _ = fmt.Fprintln(os.Stdout, made.summary())
}

// made is what run made: of what, how many places, and how many lines
// were left out.
type made struct {
	origin          places.Origin
	places, skipped int
}

// summary is the line genplaces prints, of which the release workflow
// takes the download's SHA-256 for its notes and SBOM: it must end in
// ", SHA-256 <hex>", see TestSummaryReleaseReads.
func (m made) summary() string {
	return fmt.Sprintf("genplaces: %d places, %d lines left out, of %s of %s, SHA-256 %s",
		m.places, m.skipped, m.origin.Source, m.origin.Date, m.origin.SHA256)
}

// nameOf is what the dump of a zip is called, e.g. cities500.
func nameOf(zip string) string {
	return strings.TrimSuffix(filepath.Base(zip), filepath.Ext(zip))
}

// leastOf is how many there have to be of what in the dump of the name: about half
// of those that cities500 had on 2 January 2027, and any number of a country's.
func leastOf(name string) map[string]int {
	if name != cities {
		return nil
	}

	//nolint:mnd // see above
	return map[string]int{
		allPlaces: 120000, withCountry: 120000, seats: 40000,
	}
}

// countsOf is how many of each there are.
func countsOf(all []places.Place) map[string]int {
	out := map[string]int{allPlaces: len(all), withCountry: 0, seats: 0}

	for i := range all {
		if all[i].Country != "" {
			out[withCountry]++
		}

		if all[i].Kind.IsSeat() {
			out[seats]++
		}
	}

	return out
}

// run writes out of the zip at from, of <name>.txt by the zip's name,
// whole or not at all. It is an error if there are fewer than the least.
func run(from, out string, least map[string]int) (made, error) {
	dump, err := geonames.ReadZip(from, nameOf(from))
	if err != nil {
		return made{}, err
	}

	if len(dump.Places) == 0 {
		return made{}, errNoPlaces
	}

	err = enough.Check(countsOf(dump.Places), least)
	if err != nil {
		return made{}, fmt.Errorf("%s: %w", from, err)
	}

	gz, _, err := places.Encode(dump.Origin, dump.Places)
	if err != nil {
		return made{}, err
	}

	err = fileio.Write(out, gz)
	if err != nil {
		return made{}, err
	}

	return made{origin: dump.Origin, places: len(dump.Places), skipped: dump.Skipped}, nil
}
