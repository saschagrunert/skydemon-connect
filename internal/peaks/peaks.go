// Package peaks has the names of the world's mountains and passes by GeoNames,
// for the planner's page to name the high ground of a flight: see NOTICE.md for
// the data. Its files are in web/peaks, made by genpeaks, and aren't in the exe:
// the page loads those of a route, a tile of package terrain each.
package peaks

import (
	"encoding/binary"
	"fmt"
	"math"

	"github.com/saschagrunert/skydemon-connect/internal/terrain"
	"github.com/saschagrunert/skydemon-connect/internal/tiles"
)

const (
	// PerDegree is what the positions of a file are in: a tenth of a minute of
	// arc, some 180 m.
	PerDegree = 600

	// MostNames is the most of Peak.Names.
	MostNames = 20

	// magic starts a file, with the version of its format.
	magic = "SDCPEAKS\x01"
	// pass and mountain are the kinds there.
	pass, mountain = 'P', 'M'
	// mostFt is above any mountain.
	mostFt = 30000
)

// Peak is a mountain, or a pass.
type Peak struct {
	Name     string
	Lat, Lon float64
	Ft       int
	IsPass   bool
	// Names is how many names GeoNames has for it, up to MostNames: the more, the
	// better known it is.
	Names int
}

// unitOf is a latitude or a longitude as a file has it.
func unitOf(degrees float64) int { return int(math.Round(degrees * PerDegree)) }

// Encode is the file of c's tile, whose peaks are best in an order in which each
// is near to the one before.
func Encode(c terrain.Corner, all []Peak) ([]byte, error) {
	raw := binary.AppendUvarint(tiles.Start(magic, c), uint64(len(all)))
	lat, lon := c.Lat*PerDegree, c.Lon*PerDegree

	for i := range all {
		one := &all[i]
		kind := byte(mountain)

		if one.IsPass {
			kind = pass
		}

		toLat, toLon := unitOf(one.Lat), unitOf(one.Lon)

		raw = append(raw, kind)
		raw = binary.AppendVarint(raw, int64(toLat-lat))
		raw = binary.AppendVarint(raw, int64(toLon-lon))
		raw = binary.AppendVarint(raw, int64(one.Ft))
		raw = binary.AppendVarint(raw, int64(one.Names))
		raw = tiles.Text(raw, one.Name)
		lat, lon = toLat, toLon
	}

	file, err := tiles.Zip(raw)
	if err != nil {
		return nil, fmt.Errorf("zip: %w", err)
	}

	return file, nil
}

// Decode reads a file, gzipped or not.
func Decode(data []byte) (terrain.Corner, []Peak, error) {
	corner, file, err := tiles.Open(magic, data)
	if err != nil {
		return terrain.Corner{}, nil, fmt.Errorf("open: %w", err)
	}

	out := make([]Peak, file.Count())
	lat, lon := corner.Lat*PerDegree, corner.Lon*PerDegree

	for i := range out {
		kind := file.Bytes(1)[0]
		lat += file.Number()
		lon += file.Number()
		out[i] = Peak{
			Lat: float64(lat) / PerDegree, Lon: float64(lon) / PerDegree,
			Ft: file.Number(), Names: file.Number(), Name: file.Text(), IsPass: kind == pass,
		}

		if !file.Failed() && !out[i].isIn(corner, kind) {
			file.Fail(tiles.ErrValue)
		}
	}

	err = file.End()
	if err != nil {
		return terrain.Corner{}, nil, fmt.Errorf("read: %w", err)
	}

	return corner, out, nil
}

// isIn reports whether p may be in the file of a corner, as one of a kind.
func (p *Peak) isIn(c terrain.Corner, kind byte) bool {
	// What is at its northern or its eastern edge may be rounded to that.
	return (kind == pass || kind == mountain) && p.Ft >= 0 && p.Ft <= mostFt &&
		p.Names >= 0 && p.Names <= MostNames &&
		p.Lat >= float64(c.Lat) && p.Lat <= float64(c.Lat+terrain.Degrees) &&
		p.Lon >= float64(c.Lon) && p.Lon <= float64(c.Lon+terrain.Degrees)
}
