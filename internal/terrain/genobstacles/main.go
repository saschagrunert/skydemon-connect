// Command genobstacles makes the files of the ground for the planner's page,
// those of web/terrain with the obstacles in them, see make web:
//
//	genobstacles <web/terrain> <out> [<obstacles.xml>]...
//
// Each is a data set of the obstacles of a country, "Area 1", in AIXM 5.1, as
// the DFS has Germany's, https://aip.dfs.de/datasets/. Without any the files are
// those of web/terrain. Of the obstacles only the highest in each hundredth of a
// degree stays, rounded up to 100 ft.
package main

import (
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/terrain"
)

const usage = "usage: genobstacles <web/terrain> <out> [<obstacles.xml>]..."

const (
	// minArgs are the program's name and the two folders.
	minArgs   = 3
	exitUsage = 2
	// fewest is less than any country's data set has: one with fewer isn't
	// whole, or has another form.
	fewest = 100
	// highestFt and lowestFt are beyond the top of any obstacle.
	highestFt = 30000
	lowestFt  = -1500
	// mostBytes is more than a data set has: Germany's has 70 MB.
	mostBytes = 1 << 30
	mostLat   = 90
	mostLon   = 180
	// feetPerMetre is for a data set in metres.
	feetPerMetre = 1 / 0.3048
)

var (
	errFew   = errors.New("too few obstacles")
	errPlace = errors.New("no position")
	errTop   = errors.New("no elevation")
)

func main() {
	if len(os.Args) < minArgs {
		_, _ = fmt.Fprintln(os.Stderr, usage)

		os.Exit(exitUsage)
	}

	made, err := run(os.Args[1], os.Args[2], os.Args[minArgs:])
	if err != nil {
		_, _ = fmt.Fprintln(os.Stderr, "genobstacles:", err)

		os.Exit(1)
	}

	_, _ = fmt.Fprintln(os.Stdout, made)
}

// run writes the files of the folder from into out, with the obstacles of sets,
// and says how many it read.
func run(from, out string, sets []string) (string, error) {
	found := map[terrain.Corner][]obstacle{}
	count := 0

	for _, name := range sets {
		all, err := readSet(name)
		if err != nil {
			return "", fmt.Errorf("%s: %w", name, err)
		}

		count += len(all)

		for _, one := range all {
			corner := terrain.CornerOf(one.Lat, one.Lon)
			found[corner] = append(found[corner], one)
		}
	}

	for _, corner := range terrain.Corners() {
		data, err := fileio.ReadFileAtMost(filepath.Join(from, corner.Name()), mostBytes)
		if err != nil {
			return "", fmt.Errorf("read: %w", err)
		}

		if all := found[corner]; len(all) > 0 {
			data, err = with(data, all)
			if err != nil {
				return "", fmt.Errorf("%s: %w", corner.Name(), err)
			}
		}

		err = fileio.WriteMkdir(filepath.Join(out, corner.Name()), data)
		if err != nil {
			return "", fmt.Errorf("write: %w", err)
		}
	}

	return fmt.Sprintf("genobstacles: %d obstacles in %s", count, out), nil
}

// with is the file of a tile with the obstacles in it.
func with(data []byte, all []obstacle) ([]byte, error) {
	corner, tile, err := terrain.Decode(data)
	if err != nil {
		return nil, fmt.Errorf("read: %w", err)
	}

	for _, one := range all {
		tile.Put(corner, one.Lat, one.Lon, one.TopFt)
	}

	data, err = terrain.Encode(corner, tile)
	if err != nil {
		return nil, fmt.Errorf("make: %w", err)
	}

	return data, nil
}

// obstacle is where one is, and how high its top is above the sea.
type obstacle struct{ Lat, Lon, TopFt float64 }

// elevatedPoint is AIXM's of that name, the place of a part of an obstacle.
type elevatedPoint struct {
	Pos       string `xml:"http://www.opengis.net/gml/3.2 pos"`
	Elevation struct {
		Unit  string `xml:"uom,attr"`
		Value string `xml:",chardata"`
	} `xml:"elevation"`
}

// readSet reads the obstacles of a data set.
func readSet(name string) ([]obstacle, error) {
	data, err := fileio.ReadFileAtMost(name, mostBytes)
	if err != nil {
		return nil, fmt.Errorf("read: %w", err)
	}

	var out []obstacle

	for from := xml.NewDecoder(bytes.NewReader(data)); ; { //nolint:gosec // only numbers are taken
		token, err := from.Token()
		if errors.Is(err, io.EOF) {
			break
		}

		if err != nil {
			return nil, fmt.Errorf("read: %w", err)
		}

		start, ok := token.(xml.StartElement)
		if !ok || start.Name.Local != "ElevatedPoint" {
			continue
		}

		var point elevatedPoint

		err = from.DecodeElement(&point, &start)
		if err != nil {
			return nil, fmt.Errorf("read: %w", err)
		}

		one, err := point.obstacle()
		if err != nil {
			return nil, err
		}

		out = append(out, one)
	}

	if len(out) < fewest {
		return nil, fmt.Errorf("%w: %d", errFew, len(out))
	}

	return out, nil
}

// obstacle is what p says.
func (p *elevatedPoint) obstacle() (obstacle, error) {
	none := obstacle{Lat: 0, Lon: 0, TopFt: 0}

	lat, lon, _ := strings.Cut(strings.TrimSpace(p.Pos), " ")
	north, isNorth := number(lat, -mostLat, mostLat)
	east, isEast := number(lon, -mostLon, mostLon)

	if !isNorth || !isEast {
		return none, fmt.Errorf("%w: %q", errPlace, p.Pos)
	}

	per, ok := map[string]float64{"FT": 1, "M": feetPerMetre}[p.Elevation.Unit]
	top, isTop := number(p.Elevation.Value, lowestFt, highestFt)

	if !ok || !isTop || top*per > highestFt {
		return none, fmt.Errorf("%w: %q %s", errTop, p.Elevation.Value, p.Elevation.Unit)
	}

	return obstacle{Lat: north, Lon: east, TopFt: top * per}, nil
}

// number is that of a text, if it is within least and most.
func number(text string, least, most float64) (float64, bool) {
	v, err := strconv.ParseFloat(strings.TrimSpace(text), 64)

	return v, err == nil && v >= least && v <= most
}
