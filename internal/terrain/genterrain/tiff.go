package main

import (
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"
	"slices"
)

// The tags of a TIFF read here, of its first picture, the whole one: of a
// cloud optimized GeoTIFF those after it are smaller copies.
const (
	tagWidth       = 256
	tagHeight      = 257
	tagCompression = 259
	tagPredictor   = 317
	tagTileWidth   = 322
	tagTileHeight  = 323
	tagTileOffset  = 324
	tagTileLength  = 325

	// deflate and floats are the only compression and predictor of the data.
	deflate = 8
	floats  = 3

	headerBytes = 8
	countBytes  = 2
	entryBytes  = 12
	typeShort   = 3
	typeLong    = 4
	valueBytes  = 4
	// mostSide is more than any picture or tile of the data has on a side.
	mostSide = 4096
)

var errTIFF = errors.New("no TIFF as the data's are")

// grid are the values of a picture, in rows from the north.
type grid struct {
	Width, Height int
	Values        []float32
}

// readTIFF reads the first picture of a little-endian TIFF of floats, in one
// tile, as each file of GLO-90 is.
func readTIFF(data []byte) (*grid, error) {
	if len(data) < headerBytes || !bytes.HasPrefix(data, []byte("II*\x00")) {
		return nil, errTIFF
	}

	tags, err := tagsOf(data, int(binary.LittleEndian.Uint32(data[4:])))
	if err != nil {
		return nil, err
	}

	if tags[tagCompression] != deflate || tags[tagPredictor] != floats ||
		!fits(tags[tagWidth], tags[tagTileWidth]) || !fits(tags[tagHeight], tags[tagTileHeight]) {
		return nil, errTIFF
	}

	from, size := tags[tagTileOffset], tags[tagTileLength]
	if from > len(data) || size > len(data)-from {
		return nil, errTIFF
	}

	return unpacked(data[from:from+size], tags[tagWidth], tags[tagHeight], tags[tagTileWidth])
}

// fits reports whether a side of a picture is one within its only tile's.
func fits(side, tile int) bool { return side >= 1 && side <= tile && tile <= mostSide }

// unpacked is the picture of width and height in a tile with rows of across
// numbers.
func unpacked(tile []byte, width, height, across int) (*grid, error) {
	rows, err := zlib.NewReader(bytes.NewReader(tile))
	if err != nil {
		return nil, fmt.Errorf("deflate: %w", err)
	}

	out := &grid{Width: width, Height: height, Values: make([]float32, 0, width*height)}
	row := make([]byte, across*valueBytes)

	for range height {
		_, err = io.ReadFull(rows, row)
		if err != nil {
			return nil, fmt.Errorf("deflate: %w", err)
		}

		out.Values = appendFloats(out.Values, row, width)
	}

	return out, nil
}

// tagsOf are the numbers of the tags of the picture at the offset, those of
// one number.
func tagsOf(data []byte, offset int) (map[int]int, error) {
	if offset > len(data)-countBytes {
		return nil, errTIFF
	}

	count := int(binary.LittleEndian.Uint16(data[offset:]))
	entries := data[offset+countBytes:]

	if len(entries) < count*entryBytes {
		return nil, errTIFF
	}

	out := map[int]int{}

	for entry := range slices.Chunk(entries[:count*entryBytes], entryBytes) {
		if binary.LittleEndian.Uint32(entry[4:]) != 1 {
			continue
		}

		tag := int(binary.LittleEndian.Uint16(entry))

		switch binary.LittleEndian.Uint16(entry[2:]) {
		case typeShort:
			out[tag] = int(binary.LittleEndian.Uint16(entry[8:]))
		case typeLong:
			out[tag] = int(binary.LittleEndian.Uint32(entry[8:]))
		}
	}

	return out, nil
}

// appendFloats adds the first width numbers of a row to out. The predictor
// of floats keeps the first byte of each number, the sign's, then the second
// of each and so on, and of each byte only what it is more than the one
// before.
func appendFloats(out []float32, row []byte, width int) []float32 {
	for i := 1; i < len(row); i++ {
		row[i] += row[i-1]
	}

	n := len(row) / valueBytes

	for i := range width {
		out = append(out, math.Float32frombits(binary.BigEndian.Uint32([]byte{
			row[i], row[n+i], row[2*n+i], row[3*n+i],
		})))
	}

	return out
}
