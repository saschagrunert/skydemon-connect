package grib

import "math/bits"

const (
	// idBits is how many bits say how a block is packed, for samples of 9 to 16
	// bits.
	idBits = 4
	// idLow is a block of nearly nothing, which one more bit says more of, and
	// idPlain one whose samples aren't packed. Any other has one less than its
	// number of each sample's last bits as they are.
	idLow, idPlain = 0, 1<<idBits - 1
	// restOfSegment is the count that says that a run of blocks of zeros goes to
	// the end of its segment, and segment how many blocks that has.
	restOfSegment = 5
	segment       = 64
	// mostZeros is more than any code's leading zeros: the largest sample.
	mostZeros = 1 << mostBits
)

// reader reads bits, the most significant of each byte first. After the end of
// its data it reads zeros, and isShort is set.
type reader struct {
	data    []byte
	at      int
	isShort bool
}

// take is the next n bits, 16 at most.
func (r *reader) take(n int) int {
	out := r.look(n)
	r.skip(n)

	return out
}

// look is what take gives, without taking it.
func (r *reader) look(n int) int {
	const perByte, window = 8, 24

	all := 0

	for i := range window / perByte {
		all <<= perByte
		if at := r.at/perByte + i; at < len(r.data) {
			all |= int(r.data[at])
		}
	}

	return all >> (window - r.at%perByte - n) & (1<<n - 1)
}

func (r *reader) skip(n int) {
	const perByte = 8

	r.at += n
	r.isShort = r.isShort || r.at > len(r.data)*perByte
}

// zeros is how many zeros there are before the next one, which it takes, too.
func (r *reader) zeros() int {
	const most = 16

	for count := 0; count < mostZeros && !r.isShort; count += most {
		next := bits.LeadingZeros16(uint16(r.look(most))) //nolint:gosec // 16 bits
		if next < most {
			r.skip(next + 1)

			return count + next
		}

		r.skip(most)
	}

	r.isShort = true

	return 0
}

// unpack reads the samples of data into out, as CCSDS 121.0-B-3 has them.
func (p *packed) unpack(data []byte, out []uint16) error {
	if p.bits == 0 {
		return nil
	}

	input := &reader{data: data}
	size := p.interval * p.block
	// What the samples are packed as: the first one of an interval as it is, and
	// how each other one differs from the one before.
	codes := make([]int, 0, size+p.block)

	for from := 0; from < len(out); from += size {
		all := out[from:min(from+size, len(out))]
		codes = codes[:0]

		for len(codes) < len(all) {
			codes = p.blocks(input, codes)

			if input.isShort || len(codes) > size {
				return ErrFormat
			}
		}

		p.undo(codes, all)
	}

	return nil
}

// blocks reads the next block into codes, or the next ones where they are of
// zeros.
func (p *packed) blocks(input *reader, codes []int) []int {
	id := input.take(idBits)
	isPairs := id == idLow && input.take(1) == 1
	end := len(codes) + p.block

	if len(codes) == 0 && id != idPlain {
		codes = append(codes, input.take(p.bits))
	}

	switch {
	case isPairs:
		return pairs(input, codes, end)
	case id == idLow:
		return p.none(input, codes, end)
	case id == idPlain:
		for len(codes) < end {
			codes = append(codes, input.take(p.bits))
		}

		return codes
	}

	first := len(codes)
	for len(codes) < end {
		codes = append(codes, input.zeros()<<(id-1))
	}

	for i := first; i < end; i++ {
		codes[i] |= input.take(id - 1)
	}

	return codes
}

// none reads a run of blocks of zeros, the first of which goes to end.
func (p *packed) none(input *reader, codes []int, end int) []int {
	run := input.zeros() + 1

	if run == restOfSegment {
		done := end/p.block - 1
		run = min(p.interval-done, segment-done%segment)
	} else if run > restOfSegment {
		run--
	}

	for stop := end + (min(run, segment)-1)*p.block; len(codes) < stop; {
		codes = append(codes, 0)
	}

	return codes
}

// pairs reads a block with one code for each two samples.
func pairs(input *reader, codes []int, end int) []int {
	// A first one that isn't packed is in a pair with a zero.
	for len(codes) < end {
		both, sum := input.zeros(), 0
		for both > sum {
			sum++
			both -= sum
		}

		if len(codes)%2 == 0 {
			codes = append(codes, sum-both)
		}

		codes = append(codes, both)
	}

	return codes
}

// undo makes samples of codes: each after the first says how far it is from the
// one before, up and down in turns as long as both can be, and then only the
// one way that can.
func (p *packed) undo(codes []int, out []uint16) {
	most := 1<<p.bits - 1
	before := codes[0]
	out[0] = uint16(before) //nolint:gosec // of so many bits

	for i := 1; i < len(out); i++ {
		code := codes[i]
		room := min(before, most-before)

		switch {
		case code > 2*room && room == before:
			before = code
		case code > 2*room:
			before = most - code
		case code%2 == 0:
			before += code / 2 //nolint:mnd // up
		default:
			before -= (code + 1) / 2 //nolint:mnd // down
		}

		out[i] = uint16(min(max(before, 0), most)) //nolint:gosec // within most
	}
}
