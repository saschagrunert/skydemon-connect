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
// position, or one of a place that is no more, is left out, and counted.
package main

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/geonames"
	"github.com/saschagrunert/skydemon-connect/internal/places"
)

const (
	// args is the program's name, the zip and the file.
	args      = 3
	exitUsage = 2
)

var errNoPlaces = errors.New("no places")

func main() {
	if len(os.Args) != args {
		_, _ = fmt.Fprintln(os.Stderr, "usage: genplaces <cities500.zip> <places.bin.gz>")

		os.Exit(exitUsage)
	}

	made, err := run(os.Args[1], os.Args[2])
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

// run writes out from the zip at in, of <name>.txt by the zip's name,
// whole or not at all.
func run(in, out string) (made, error) {
	dump, err := geonames.ReadZip(in, strings.TrimSuffix(filepath.Base(in), filepath.Ext(in)))
	if err != nil {
		return made{}, err
	}

	if len(dump.Places) == 0 {
		return made{}, errNoPlaces
	}

	var b bytes.Buffer

	err = places.Write(&b, dump.Origin, dump.Places)
	if err != nil {
		return made{}, err
	}

	err = fileio.Write(out, b.Bytes())
	if err != nil {
		return made{}, err
	}

	return made{origin: dump.Origin, places: len(dump.Places), skipped: dump.Skipped}, nil
}
