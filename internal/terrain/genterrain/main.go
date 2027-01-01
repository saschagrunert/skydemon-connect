// Command genterrain makes the files of package terrain, web/terrain, of
// Copernicus DEM GLO-90, the elevation of the earth's surface each 3
// seconds, as Amazon's Registry of Open Data has it,
// https://registry.opendata.aws/copernicus-dem/:
//
//	go run ./internal/terrain/genterrain web/terrain
//
// That reads 26,000 files, about 70 GB, and keeps the highest elevation of
// each cell, so it takes ten minutes or more. The data hasn't changed since
// 2021, so there is no need to do it again but for another format.
package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/terrain"
)

const (
	// args is the program's name and the folder.
	args      = 2
	exitUsage = 2
	// source is where the data is: list names a folder for each degree with
	// land, with the file of it, and what isn't there is the sea.
	source = "https://copernicus-dem-90m.s3.eu-central-1.amazonaws.com/"
	list   = "tileList.txt"
	// maxSource is more than any of the files has.
	maxSource = 32 << 20
	// tries is how often a file is asked for, each time after a longer wait,
	// and patience how long one may take.
	tries    = 6
	patience = 2 * time.Minute
	// perCPU is how many files are read at a time for each processor, as
	// each mostly waits for the network.
	perCPU = 12
	// metresPerFoot is what a foot is.
	metresPerFoot = 0.3048
	// highestM and lowestM are beyond any ground.
	highestM = 8900
	lowestM  = -600
)

var (
	errStatus = errors.New("status")
	errName   = errors.New("no name of a degree")
	errNone   = errors.New("no degree with land")
	errHeight = errors.New("no elevation")

	// nameRE is a folder's name, by the degree's southwest corner.
	nameRE = regexp.MustCompile(`^Copernicus_DSM_COG_30_([NS])(\d\d)_00_([EW])(\d\d\d)_00_DEM$`)
)

func main() {
	if len(os.Args) != args {
		_, _ = fmt.Fprintln(os.Stderr, "usage: genterrain <folder>")

		os.Exit(exitUsage)
	}

	err := run(context.Background(), source, os.Args[1])
	if err != nil {
		_, _ = fmt.Fprintln(os.Stderr, "genterrain:", err)

		os.Exit(1)
	}
}

// degree are the cells of one, in rows from the south.
type degree [terrain.PerDegree * terrain.PerDegree]uint16

// run writes to the folder out the tiles of the data at from.
func run(ctx context.Context, from, out string) error {
	names, err := get(ctx, from+list)
	if err != nil {
		return err
	}

	tiles := map[terrain.Corner]*terrain.Tile{}
	for _, c := range terrain.Corners() {
		tiles[c] = new(terrain.Tile)
	}

	err = fill(ctx, from, strings.Fields(string(names)), tiles)
	if err != nil {
		return err
	}

	for c, tile := range tiles {
		data, err := terrain.Encode(c, tile)
		if err != nil {
			return fmt.Errorf("%s: %w", c.Name(), err)
		}

		err = fileio.WriteMkdir(filepath.Join(out, c.Name()), data)
		if err != nil {
			return fmt.Errorf("write: %w", err)
		}
	}

	return nil
}

// fill puts the degrees of names into tiles, several at a time.
func fill(
	ctx context.Context, from string, names []string, tiles map[terrain.Corner]*terrain.Tile,
) error {
	if len(names) == 0 {
		return errNone
	}

	ctx, stop := context.WithCancelCause(ctx)
	defer stop(nil)

	next := make(chan string)

	var (
		all  sync.WaitGroup
		lock sync.Mutex
		done int
	)

	for range runtime.NumCPU() * perCPU {
		all.Go(func() {
			for name := range next {
				lat, lon, cells, err := degreeOf(ctx, from, name)
				if err != nil {
					stop(fmt.Errorf("%s: %w", name, err))

					continue
				}

				lock.Lock()
				put(tiles, lat, lon, cells)

				done++
				if done%1000 == 0 {
					_, _ = fmt.Fprintf(os.Stderr, "%d of %d\n", done, len(names))
				}
				lock.Unlock()
			}
		})
	}

	for _, name := range names {
		if ctx.Err() != nil {
			break
		}

		next <- name
	}

	close(next)
	all.Wait()

	if ctx.Err() != nil {
		return fmt.Errorf("read: %w", context.Cause(ctx))
	}

	return nil
}

// put puts the cells of the degree at lat, lon into its tile.
func put(tiles map[terrain.Corner]*terrain.Tile, lat, lon int, cells *degree) {
	south := floor(lat, terrain.Degrees, terrain.SouthLat)
	west := floor(lon, terrain.Degrees, terrain.WestLon)
	tile := tiles[terrain.Corner{Lat: south, Lon: west}]

	for i, v := range cells {
		row := (lat-south)*terrain.PerDegree + i/terrain.PerDegree
		col := (lon-west)*terrain.PerDegree + i%terrain.PerDegree
		tile.Cells[row*terrain.Side+col] = v
	}
}

// floor is the last of from, from+step and so on that isn't above v.
func floor(v, step, from int) int { return from + (v-from)/step*step }

// degreeOf reads the degree of the folder name.
func degreeOf(ctx context.Context, from, name string) (int, int, *degree, error) {
	parts := nameRE.FindStringSubmatch(name)
	if parts == nil {
		return 0, 0, nil, errName
	}

	lat, _ := strconv.Atoi(parts[2])
	lon, _ := strconv.Atoi(parts[4])

	if parts[1] == "S" {
		lat = -lat
	}

	if parts[3] == "W" {
		lon = -lon
	}

	data, err := get(ctx, from+name+"/"+name+".tif")
	if err != nil {
		return 0, 0, nil, err
	}

	values, err := readTIFF(data)
	if err != nil {
		return 0, 0, nil, err
	}

	cells, err := highest(values)

	return lat, lon, cells, err
}

// highest are the cells of a degree's grid, each the highest of its values.
// The grid's first row and column are at the degree's north and west edge.
func highest(from *grid) (*degree, error) {
	out := new(degree)

	for i, height := range from.Values {
		if !(height >= lowestM && height <= highestM) { // also for no number
			return nil, fmt.Errorf("%w: %v m", errHeight, height)
		}

		row, col := i/from.Width, i%from.Width
		// Of the edge in the north, the last cell south of it.
		north := min((from.Height-row)*terrain.PerDegree/from.Height, terrain.PerDegree-1)
		cell := &out[north*terrain.PerDegree+col*terrain.PerDegree/from.Width]
		*cell = max(*cell, units(float64(height)))
	}

	return out, nil
}

// units is an elevation in terrain.UnitFt, rounded up, 0 below the sea.
func units(m float64) uint16 {
	return uint16(math.Ceil(max(m, 0) / metresPerFoot / terrain.UnitFt))
}

// get is what is at url, asked for a few times where it doesn't come.
func get(ctx context.Context, url string) ([]byte, error) {
	var err error

	for n := range tries {
		select {
		case <-ctx.Done():
			return nil, fmt.Errorf("get: %w", context.Cause(ctx))
		case <-time.After(time.Duration(n*n) * time.Second):
		}

		var data []byte

		data, err = getOnce(ctx, url)
		if err == nil {
			return data, nil
		}
	}

	return nil, err
}

func getOnce(ctx context.Context, url string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, patience)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, http.NoBody)
	if err != nil {
		return nil, fmt.Errorf("get: %w", err)
	}

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("get: %w", err)
	}

	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("get: %w %s", errStatus, resp.Status)
	}

	data, err := fileio.ReadAtMost(io.Reader(resp.Body), maxSource)
	if err != nil {
		return nil, fmt.Errorf("get: %w", err)
	}

	return data, nil
}
