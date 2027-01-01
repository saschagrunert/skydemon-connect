// Command fetchopenaip fetches what make web needs of openAIP's data,
// https://www.openaip.net, of the whole world, into a folder:
//
//	OPENAIP_API_KEY=... fetchopenaip <folder>
//
// It writes reporting-points.json, airports.json, navaids.json and
// airspaces.json, each with the day and the items as openAIP's Core API has
// them, see
// https://api.core.openaip.net/api/schemas/response/airport/airport-schema.json
// and the like, cut to the fields of lists. A list that isn't whole, e.g. as
// openAIP's data was edited meanwhile, is fetched anew, and if it never is,
// nothing is written.
//
// The key goes into a request's header alone, never into an address, a file or
// an error. The data is under CC BY-NC 4.0, see NOTICE.md.
package main

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

const (
	// args is the program's name and the folder.
	args      = 2
	exitUsage = 2
	keyName   = "OPENAIP_API_KEY"
	api       = "https://api.core.openaip.net/api/"
	// gap is the time between two requests: openAIP asks clients to go easy on
	// it, and has a limit that it gives no number of.
	gap = time.Second
)

var errNoKey = errors.New("no " + keyName)

// list is one of openAIP's.
type list struct {
	// Name is as in its address, and its file's, and Fields are those of an item
	// that are asked for, with a comma between them.
	Name, Fields string
	// PerPage is how many items a request asks for, at most 1000.
	PerPage int
}

// lists are those the page needs.
func lists() []list {
	const most = 1000

	return []list{
		{Name: "reporting-points", PerPage: most, Fields: "_id,name,airports,geometry"},
		{Name: "airports", PerPage: most, Fields: "_id,icaoCode,altIdentifier"},
		{Name: "navaids", PerPage: most, Fields: "_id,name,identifier,type,geometry"},
		// Over half a gigabyte, as its outlines are fine: see genairspace.
		{
			Name: "airspaces", PerPage: most,
			Fields: "_id,name,type,icaoClass,byNotam,activeUntil,lowerLimit,upperLimit,geometry",
		},
	}
}

func main() {
	if len(os.Args) != args {
		_, _ = fmt.Fprintln(os.Stderr, "usage: "+keyName+"=... fetchopenaip <folder>")

		os.Exit(exitUsage)
	}

	asks := newClient(api, os.Getenv(keyName))

	err := run(context.Background(), asks, os.Args[1], time.Now().UTC())
	if err != nil {
		_, _ = fmt.Fprintln(os.Stderr, "fetchopenaip:", err)

		os.Exit(1)
	}
}

// run fetches the lists, and then writes all of them into folder.
func run(ctx context.Context, c *client, folder string, day time.Time) error {
	if c.Key == "" {
		return errNoKey
	}

	files := map[string][]byte{}

	for _, one := range lists() {
		items, err := c.whole(ctx, one)
		if err != nil {
			return fmt.Errorf("%s: %w", one.Name, err)
		}

		data, err := json.Marshal(struct {
			Fetched string           `json:"fetched"`
			Items   []jsontext.Value `json:"items"`
		}{day.Format(time.DateOnly), items})
		if err != nil {
			return fmt.Errorf("%s: %w", one.Name, err)
		}

		files[one.Name] = data

		_, _ = fmt.Fprintf(os.Stdout, "fetchopenaip: %d %s, %d bytes\n", len(items),
			strings.ReplaceAll(one.Name, "-", " "), len(data))
	}

	for name, data := range files {
		err := fileio.WriteMkdir(filepath.Join(folder, name+".json"), data)
		if err != nil {
			return fmt.Errorf("write: %w", err)
		}
	}

	return nil
}
