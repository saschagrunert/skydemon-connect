// Command fetchgafor works out a GAFOR of the newest run of ICON-D2, the
// weather model of DWD, the German weather service, for the next two days:
//
//	fetchgafor <places.json> <gafor.json> [<run>]
//
// It reads the areas and routes from the first file, web/gafor/places.json,
// fetches some 130 MB from https://opendata.dwd.de/, and writes the second one,
// which the planner's page shows, see internal/gafor. A run comes every three
// hours, and its last file about an hour after it began: until then the run
// before counts. If a part of it can't be had, nothing is written. Nor is it
// where none is newer than the third argument, when the run began of which there
// is a GAFOR already, e.g. 2027-01-02T15:00:00Z.
//
// The model's data is under CC BY 4.0, see NOTICE.md.
package main

import (
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fetch"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/gafor"
	"github.com/saschagrunert/skydemon-connect/internal/grib"
	"github.com/saschagrunert/skydemon-connect/internal/throttle"
)

const (
	// args is the program's name and the two files, and mostArgs has the run.
	args      = 3
	mostArgs  = 4
	model     = "https://opendata.dwd.de/weather/nwp/v1/m/icon-d2/p/"
	userAgent = "SkyDemonConnect"
	// timeout bounds a request, its answer included.
	timeout = time.Minute
	// tries is how often a file is asked for, with firstWait before the second
	// try, which doubles.
	tries     = 5
	firstWait = 5 * time.Second
	// maxFile is far more than a field has, below 1 MB.
	maxFile = 16 << 20
	// every is the time between two runs, and runs how many are tried.
	every = 3 * time.Hour
	runs  = 4
	// lastHour is how far a run goes, and period how many hours one of a GAFOR
	// has.
	lastHour = 48
	period   = 2
)

var (
	errUsage  = errors.New("usage: fetchgafor <places.json> <gafor.json> [<run>]")
	errStatus = errors.New("DWD answered")
	errNone   = errors.New("not there")
	errNoRun  = errors.New("no whole run")
	errOld    = errors.New("no run is newer")
	errSize   = errors.New("larger than it may be")
	errCells  = errors.New("another number of cells")
)

// The fields of the model that are read, by their places there: those of each
// hour, and those that stay the same.
const (
	ceiling  = "CEILING"
	humidity = "RELHUM_2M"
	// cloud is that of the lowest of the model's levels, 10 m above the ground.
	cloud   = "QC/lvt1/150/lv1/65"
	rain    = "PRR_GSP"
	snow    = "PRS_GSP"
	weather = "WW"

	latitude, longitude, ground = "CLAT", "CLON", "HSURF"
)

func main() {
	asks := &client{
		URL: model, Wait: firstWait, http: fetch.NewClient(timeout, 0, fetch.NoRedirects),
	}

	has, err := hasOf(os.Args)
	if err == nil {
		err = run(context.Background(), asks, time.Now(), has, os.Args[1], os.Args[2])
	}

	if err != nil {
		_, _ = fmt.Fprintln(os.Stderr, "fetchgafor:", err)

		os.Exit(1)
	}
}

// hasOf is when the run began that the program's arguments say there is a GAFOR
// of, zero for none, also where it is empty, as the Makefile gives it.
func hasOf(all []string) (time.Time, error) {
	if len(all) < args || len(all) > mostArgs {
		return time.Time{}, errUsage
	}

	if len(all) == args || all[args] == "" {
		return time.Time{}, nil
	}

	has, err := time.Parse(time.RFC3339, all[args])
	if err != nil {
		return time.Time{}, fmt.Errorf("the run: %w", err)
	}

	return has, nil
}

// forecast is what the page reads.
type forecast struct {
	// Run is when the model's run began, and From when the first period does.
	Run  time.Time `json:"run"`
	From time.Time `json:"from"`
	// Hours is how long each period is.
	Hours int `json:"hours"`
	// Places has the periods of each place, by its country and number.
	Places map[string][]gafor.Outlook `json:"places"`
}

// run works out the forecast for the places in the file from, and writes it,
// unless none is newer than the run that began at has, zero for none.
func run(ctx context.Context, c *client, now, has time.Time, from, file string) error {
	data, err := fileio.ReadFileAtMost(from, maxFile)
	if err != nil {
		return fmt.Errorf("read: %w", err)
	}

	places, err := gafor.Places(data)
	if err != nil {
		return fmt.Errorf("%s: %w", from, err)
	}

	began, err := c.newest(ctx, now, has)
	if errors.Is(err, errOld) {
		_, _ = fmt.Fprintf(os.Stdout, "fetchgafor: %v than that of %s\n",
			err, has.Format(time.RFC3339))

		return nil
	}

	if err != nil {
		return err
	}

	sites, err := c.sites(ctx, began, places)
	if err != nil {
		return err
	}

	out, err := c.forecast(ctx, began, sites)
	if err != nil {
		return err
	}

	data, err = json.Marshal(out, json.Deterministic(true))
	if err != nil {
		return fmt.Errorf("encode: %w", err)
	}

	err = fileio.WriteMkdir(file, data)
	if err != nil {
		return fmt.Errorf("write: %w", err)
	}

	_, _ = fmt.Fprintf(os.Stdout, "fetchgafor: %d places, run of %s\n",
		len(sites), began.Format(time.RFC3339))

	return nil
}

// client asks DWD.
type client struct {
	URL string
	// Wait is that before a second try.
	Wait time.Duration
	http *http.Client
}

// newest is when the newest run began that is there as a whole: one whose last
// hour has each field. It asks for none that isn't newer than has, and fails
// with errOld once it gets there. One of has too long ago is no reason to be
// silent: the runs tried are all newer then, and none there is an error.
func (c *client) newest(ctx context.Context, now, has time.Time) (time.Time, error) {
	first := now.UTC().Truncate(every)

	for i := range runs {
		began := first.Add(-time.Duration(i) * every)
		if !began.After(has) {
			return time.Time{}, errOld
		}

		_, err := c.hour(ctx, began, lastHour)
		if err == nil || !errors.Is(err, errNone) {
			return began, err
		}
	}

	return time.Time{}, errNoRun
}

// sites are the places with the model's cells there.
func (c *client) sites(
	ctx context.Context, began time.Time, places []gafor.Place,
) ([]*gafor.Site, error) {
	fields, err := c.fields(ctx, began, 0, latitude, longitude, ground)
	if err != nil {
		return nil, err
	}

	grid := &gafor.Grid{
		Lat: fields[latitude], Lon: fields[longitude], Ground: fields[ground],
	}
	out := make([]*gafor.Site, len(places))

	for i := range places {
		out[i], err = grid.Site(&places[i])
		if err != nil {
			return nil, fmt.Errorf("the places: %w", err)
		}
	}

	return out, nil
}

// forecast works out all periods of a run that it has as a whole. They begin at
// even hours, in UTC.
func (c *client) forecast(
	ctx context.Context, began time.Time, sites []*gafor.Site,
) (*forecast, error) {
	// The model has no weather yet for the hour it begins with.
	first := 1 + (began.Hour()+1)%period
	out := &forecast{
		Run: began, From: began.Add(time.Duration(first) * time.Hour), Hours: period,
		Places: map[string][]gafor.Outlook{},
	}

	var hours []*gafor.Hour

	for at := first; at <= lastHour; at++ {
		one, err := c.hour(ctx, began, at)
		if err != nil {
			return nil, err
		}

		hours = append(hours, one)
		if len(hours) <= period {
			continue
		}

		for _, site := range sites {
			out.Places[site.ID()] = append(out.Places[site.ID()], site.Of(hours))
		}

		// The end of a period is the start of the next.
		hours = hours[period:]
	}

	return out, nil
}

// hour is the weather so many hours after the run began.
func (c *client) hour(ctx context.Context, began time.Time, at int) (*gafor.Hour, error) {
	fields, err := c.fields(ctx, began, at, ceiling, humidity, cloud, rain, snow, weather)
	if err != nil {
		return nil, err
	}

	return &gafor.Hour{
		Ceiling: fields[ceiling], Humidity: fields[humidity], Cloud: fields[cloud],
		Rain: fields[rain], Snow: fields[snow], Weather: fields[weather],
	}, nil
}

// fields fetches some fields of an hour at once, which have to be of the same
// grid.
func (c *client) fields(
	ctx context.Context, began time.Time, hour int, names ...string,
) (map[string][]float32, error) {
	var all sync.WaitGroup

	values := make([][]float32, len(names))
	errs := make([]error, len(names))

	for i, name := range names {
		all.Go(func() { values[i], errs[i] = c.field(ctx, began, hour, name) })
	}

	all.Wait()

	err := errors.Join(errs...)
	if err != nil {
		return nil, err
	}

	out := map[string][]float32{}

	for i, name := range names {
		if len(values[i]) != len(values[0]) {
			return nil, fmt.Errorf("%s: %w", name, errCells)
		}

		out[name] = values[i]
	}

	return out, nil
}

// field is one field of an hour.
func (c *client) field(
	ctx context.Context, began time.Time, at int, name string,
) ([]float32, error) {
	path := fmt.Sprintf("%s/r/%s/s/PT%03dH00M.grib2",
		name, url.PathEscape(began.Format("2006-01-02T15:04")), at)

	data, err := c.get(ctx, path)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}

	values, err := grib.Read(data)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}

	return values, nil
}

// get is what is at path, asked for a few times.
func (c *client) get(ctx context.Context, path string) ([]byte, error) {
	for try := 1; ; try++ {
		data, err := c.ask(ctx, path)
		if err == nil || try == tries || errors.Is(err, errNone) {
			return data, err
		}

		wait := c.Wait << (try - 1)

		_, _ = fmt.Fprintf(os.Stdout, "fetchgafor: again in %s: %v\n", wait, err)

		slept := throttle.Sleep(ctx, wait)
		if slept != nil {
			return nil, slept
		}
	}
}

// ask asks for what is at path once.
func (c *client) ask(ctx context.Context, path string) ([]byte, error) {
	resp, err := fetch.Get(ctx, c.http, c.URL+path, userAgent, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = resp.Body.Close() }()

	switch resp.StatusCode {
	case http.StatusOK:
	case http.StatusNotFound:
		return nil, errNone
	default:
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
