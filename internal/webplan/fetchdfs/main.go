// Command fetchdfs fetches what make web needs of the data sets of DFS, the
// German air traffic control, https://aip.dfs.de/datasets/, into a folder:
//
//	fetchdfs <folder>
//
// It writes waypoints.xml, navaids.xml, obstacles.xml, airfields.xml and
// runways.xml, in AIXM 5.1 as DFS has them, of the cycle that is effective now.
// Their names there change with each cycle, so they are looked up in its
// metadata, see
// https://aip.dfs.de/datasets/documentation/rest_api_documentation.pdf, which
// has their checksums, too. If one of them can't be had, nothing is written.
//
// The data is under CC BY 4.0, see NOTICE.md.
//
// And it writes aip.js, the list of the pages of DFS's AIP VFR on the web, which
// the planner's page links. That is no interface of DFS's, so without it there
// are only no links.
package main

import (
	"context"
	"crypto/sha512"
	"encoding/hex"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fetch"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

const (
	// args is the program's name and the folder.
	args      = 2
	exitUsage = 2
	api       = "https://aip.dfs.de/datasets/rest/"
	// pages is the list of the AIP's pages, and pagesFile its file here.
	pages     = "https://aip.dfs.de/BasicVFR/js/config.js"
	pagesFile = "aip.js"
	userAgent = "SkyDemonConnect"
	// timeout bounds a request, its answer included.
	timeout = 2 * time.Minute
	// tries is how often a file is asked for, with firstWait before the second
	// try, which doubles.
	tries     = 5
	firstWait = 5 * time.Second
	// maxFile is far more than a file has: the obstacles are 70 MB.
	maxFile = 128 << 20
	// amdtNow is the cycle that is effective now, and format the one fetched.
	amdtNow = 0
	format  = "AIXM 5.1"
)

var (
	errStatus = errors.New("DFS answered")
	errNoSet  = errors.New("not among DFS's data sets")
	errSum    = errors.New("another checksum than DFS's metadata has")
	errSize   = errors.New("larger than it may be")
)

// sets are the data sets the page needs, by the names of their files here.
func sets() map[string]string {
	return map[string]string{
		"waypoints": "ED Waypoints", "navaids": "ED Navaids", "obstacles": "ED Obstacles Area 1",
		"airfields": "ED AirportHeliport", "runways": "ED Runway",
	}
}

func main() {
	if len(os.Args) != args {
		_, _ = fmt.Fprintln(os.Stderr, "usage: fetchdfs <folder>")

		os.Exit(exitUsage)
	}

	asks := &client{
		URL:   api,
		Pages: pages,
		Wait:  firstWait,
		http:  fetch.NewClient(timeout, 0, fetch.NoRedirects),
	}

	err := run(context.Background(), asks, os.Args[1])
	if err != nil {
		_, _ = fmt.Fprintln(os.Stderr, "fetchdfs:", err)

		os.Exit(1)
	}
}

// run fetches the data sets, and then writes all of them into folder.
func run(ctx context.Context, c *client, folder string) error {
	listed, err := c.releases(ctx)
	if err != nil {
		return fmt.Errorf("the metadata: %w", err)
	}

	files := map[string][]byte{}

	for name, set := range sets() {
		from, ok := listed[set]
		if !ok {
			return fmt.Errorf("%s: %w", set, errNoSet)
		}

		files[name+".xml"], err = c.fetch(ctx, &from)
		if err != nil {
			return fmt.Errorf("%s: %w", from.File, err)
		}
	}

	list, err := c.get(ctx, c.Pages)
	if err == nil {
		files[pagesFile] = list
	} else {
		_, _ = fmt.Fprintf(os.Stdout, "::warning::fetchdfs: no links to the AIP: %v\n", err)
	}

	for name, data := range files {
		err := fileio.WriteMkdir(filepath.Join(folder, name), data)
		if err != nil {
			return fmt.Errorf("write: %w", err)
		}
	}

	return nil
}

// release is a file of a data set.
type release struct {
	Type     string `json:"type"`
	File     string `json:"filename"`
	Checksum struct {
		Value string `json:"value"`
	} `json:"checksum"`
}

// entry is a data set, or a group of them.
type entry struct {
	Name     string    `json:"name"`
	Items    []entry   `json:"items"`
	Releases []release `json:"releases"`
}

// client asks DFS, one request at a time.
type client struct {
	URL string
	// Pages is where the list of the AIP's pages is.
	Pages string
	// Wait is that before a second try.
	Wait time.Duration
	http *http.Client
}

// fetch is the file of a release, as its sum has it.
func (c *client) fetch(ctx context.Context, from *release) ([]byte, error) {
	data, err := c.get(ctx, fmt.Sprintf("%s%d/%s", c.URL, amdtNow, url.PathEscape(from.File)))
	if err != nil {
		return nil, err
	}

	sum := sha512.Sum512(data)
	if !strings.EqualFold(hex.EncodeToString(sum[:]), from.Checksum.Value) {
		return nil, errSum
	}

	_, _ = fmt.Fprintf(os.Stdout, "fetchdfs: %s, %d bytes\n", from.File, len(data))

	return data, nil
}

// releases are the files in format of the cycle that is effective now, by the
// names of their data sets.
func (c *client) releases(ctx context.Context) (map[string]release, error) {
	data, err := c.get(ctx, c.URL)
	if err != nil {
		return nil, err
	}

	var all struct {
		Cycles []struct {
			Amdt     int `json:"Amdt"`
			Metadata struct {
				Sets []entry `json:"datasets"`
			} `json:"Metadata"`
		} `json:"Amdts"`
	}

	err = json.Unmarshal(data, &all)
	if err != nil {
		return nil, fmt.Errorf("read: %w", err)
	}

	out := map[string]release{}

	for i := range all.Cycles {
		if all.Cycles[i].Amdt == amdtNow {
			filesOf(all.Cycles[i].Metadata.Sets, out)
		}
	}

	return out, nil
}

// filesOf puts the files in format of entries into out.
func filesOf(entries []entry, out map[string]release) {
	for i := range entries {
		one := &entries[i]
		filesOf(one.Items, out)

		for _, file := range one.Releases {
			if file.Type == format {
				out[one.Name] = file
			}
		}
	}
}

// get is what is at address, asked for a few times.
func (c *client) get(ctx context.Context, address string) ([]byte, error) {
	for try := 1; ; try++ {
		data, err := c.ask(ctx, address)
		if err == nil || try == tries {
			return data, err
		}

		wait := c.Wait << (try - 1)

		_, _ = fmt.Fprintf(os.Stdout, "fetchdfs: again in %s: %v\n", wait, err)

		slept := throttle.Sleep(ctx, wait)
		if slept != nil {
			return nil, slept
		}
	}
}

// ask asks for what is at address once.
func (c *client) ask(ctx context.Context, address string) ([]byte, error) {
	resp, err := fetch.Get(ctx, c.http, address, userAgent, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%w %s", errStatus, resp.Status)
	}

	data, err := io.ReadAll(io.LimitReader(resp.Body, maxFile+1))
	if err != nil {
		return nil, fmt.Errorf("read: %w", err)
	}

	if len(data) > maxFile {
		return nil, errSize
	}

	return data, nil
}
