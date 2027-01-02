// Package grib reads the fields of a weather model that DWD, the German weather
// service, gives as GRIB2: one message a file, its values packed by CCSDS
// 121.0-B, the lossless compression of satellites' data, which GRIB calls
// template 5.42. Of the grid it reads nothing but how many cells it has: where
// each is, is a field of its own.
package grib

import (
	"encoding/binary"
	"errors"
	"fmt"
	"math"
)

var (
	// ErrFormat is what Read gives for a file that is no whole GRIB2 message.
	ErrFormat = errors.New("not a whole GRIB2 message")
	// ErrPacking is what it gives for values packed in another way.
	ErrPacking = errors.New("packed in a way that isn't read")
)

const (
	// headSize is that of a message's head, and endSize that of its end, "7777".
	headSize, endSize = 16, 4
	edition           = 2
	// sectionHead is the size of a section's length and number.
	sectionHead = 5
	// mostCells is more than a grid of DWD's has: 542,040 over Germany.
	mostCells = 4_000_000

	grid, packing, bitmap, values = 3, 5, 6, 7

	// gridSize is the least of section 3, with the number of cells.
	gridSize = 10

	// packingSize is the size of section 5 with template 5.42, and ccsds its
	// number.
	packingSize, ccsds = 25, 42
	// sameBitmap is the indicator of a bitmap that follows, and noBitmap that of
	// none.
	sameBitmap, noBitmap = 0, 255
	// flags are those of the compression that DWD sets: its samples are without
	// a sign, in bytes with the most significant first, and each is but how it
	// differs from the one before. Three bytes for 17 to 24 bits, the one more
	// that DWD sets, says nothing of the 16 that it has.
	flags = 0b1110
	// mostBits is that of the samples read.
	mostBits = 16
)

// Read is the values of a message, one for each cell of its grid, NaN for one
// without a value.
func Read(data []byte) ([]float32, error) {
	sections, err := sectionsOf(data)
	if err != nil {
		return nil, err
	}

	pack, err := packingOf(sections[packing])
	if err != nil {
		return nil, err
	}

	if len(sections[values]) < sectionHead || len(sections[grid]) < gridSize {
		return nil, ErrFormat
	}

	samples := make([]uint16, pack.count)

	err = pack.unpack(sections[values][sectionHead:], samples)
	if err != nil {
		return nil, err
	}

	return pack.cells(samples, sections[bitmap], int(binary.BigEndian.Uint32(sections[grid][6:])))
}

// sectionsOf is each section of a message, its head included, by its number.
func sectionsOf(data []byte) (map[byte][]byte, error) {
	order := binary.BigEndian

	isWhole := len(data) >= headSize+endSize &&
		string(data[:4]) == "GRIB" && data[7] == edition &&
		order.Uint64(data[8:]) == uint64(len(data)) &&
		string(data[len(data)-endSize:]) == "7777"
	if !isWhole {
		return nil, ErrFormat
	}

	out := map[byte][]byte{}

	for rest := data[headSize : len(data)-endSize]; len(rest) > 0; {
		if len(rest) < sectionHead {
			return nil, ErrFormat
		}

		size := int(order.Uint32(rest))
		if size < sectionHead || size > len(rest) {
			return nil, ErrFormat
		}

		out[rest[4]] = rest[:size]
		rest = rest[size:]
	}

	return out, nil
}

// packed is how the values of a message are packed.
type packed struct {
	// count is how many values there are.
	count int
	// bits is how many a sample has, block how many samples a block, and
	// interval how many blocks there are from one sample as it is to the next.
	bits, block, interval int
	// least and step are the value of the sample 0 and what each adds.
	least, step float64
}

// packingOf reads section 5.
func packingOf(s []byte) (*packed, error) {
	order := binary.BigEndian

	if len(s) < packingSize {
		return nil, ErrFormat
	}

	if template := order.Uint16(s[9:]); template != ccsds {
		return nil, fmt.Errorf("%w: template 5.%d", ErrPacking, template)
	}

	const ten = 10

	decimal := math.Pow(ten, -float64(signed(order.Uint16(s[17:]))))
	out := &packed{
		count:    int(order.Uint32(s[5:])),
		bits:     int(s[19]),
		block:    int(s[22]),
		interval: int(order.Uint16(s[23:])),
		least:    float64(math.Float32frombits(order.Uint32(s[11:]))) * decimal,
		step:     math.Ldexp(decimal, signed(order.Uint16(s[15:]))),
	}

	if out.count > mostCells {
		return nil, ErrFormat
	}

	if !out.isRead() || s[21] != flags && out.bits != 0 {
		return nil, fmt.Errorf("%w: %d bits, flags %b", ErrPacking, out.bits, s[21])
	}

	return out, nil
}

// isRead tells whether unpack reads such samples.
func (p *packed) isRead() bool {
	const least, step, most = 8, 8, 64

	// Without bits all values are the least.
	return p.bits == 0 || p.bits > mostBits/2 && p.bits <= mostBits && p.interval > 0 &&
		p.block >= least && p.block <= most && p.block%step == 0
}

// signed is a number whose first bit is its sign.
func signed(n uint16) int {
	const sign = 1 << 15

	if n&sign != 0 {
		return -int(n &^ sign)
	}

	return int(n)
}

// cells is the value of each of count cells, with section 6, which says which
// have one.
func (p *packed) cells(samples []uint16, s []byte, count int) ([]float32, error) {
	value := func(i int) float32 { return float32(p.least + float64(samples[i])*p.step) }

	if len(s) <= sectionHead {
		return nil, ErrFormat
	}

	switch s[sectionHead] {
	case noBitmap:
		if count != len(samples) {
			return nil, ErrFormat
		}

		out := make([]float32, len(samples))
		for i := range out {
			out[i] = value(i)
		}

		return out, nil
	case sameBitmap:
		return withGaps(s[sectionHead+1:], count, len(samples), value)
	default:
		return nil, fmt.Errorf("%w: bitmap %d", ErrPacking, s[sectionHead])
	}
}

// withGaps is the value of each of count cells that has its bit in bits, of
// which there are some.
func withGaps(bits []byte, count, some int, value func(i int) float32) ([]float32, error) {
	const perByte = 8

	if len(bits) != (count+perByte-1)/perByte {
		return nil, ErrFormat
	}

	next := 0
	out := make([]float32, count)

	for i := range out {
		out[i] = float32(math.NaN())

		if bits[i/perByte]&(1<<(perByte-1-i%perByte)) == 0 {
			continue
		}

		if next == some {
			return nil, ErrFormat
		}

		out[i] = value(next)
		next++
	}

	if next != some {
		return nil, ErrFormat
	}

	return out, nil
}
