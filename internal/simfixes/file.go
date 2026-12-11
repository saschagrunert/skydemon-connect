package simfixes

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
)

// The sim's fixes of a kind are kept between sessions as a gzipped file:
// magic, then each fix as its latitude and longitude in units, int32
// little-endian, its ident, NUL-padded, and its region. A whole world's
// waypoints take a few MB.
const (
	magic = "SDCFIX1\n"
	// latAt, lonAt, identAt and regionAt are where a fix's fields are in
	// its record, of record bytes.
	latAt    = 0
	lonAt    = latAt + 4
	identAt  = lonAt + 4
	regionAt = identAt + MaxIdent
	record   = regionAt + regionLen
	// maxFixes bounds the fixes of a kind read and kept, and so the
	// memory they take: far more than the whole world's waypoints.
	maxFixes = 4 << 20
)

var (
	errNotFixes = errors.New("not a file of the sim's fixes")
	errNoFixes  = errors.New("no fixes in the file")
)

// write writes fixes to w, compressed, limit at most.
func write(w io.Writer, fixes []Fix, limit int) error {
	zipped := gzip.NewWriter(w)
	out := bufio.NewWriter(zipped)

	_, _ = out.WriteString(magic)

	var b [record]byte

	for i := range fixes[:min(len(fixes), limit)] {
		f := &fixes[i]
		_, _ = binary.Encode(b[latAt:], binary.LittleEndian, f.lat)
		_, _ = binary.Encode(b[lonAt:], binary.LittleEndian, f.lon)
		copy(b[identAt:], f.ident[:])
		copy(b[regionAt:], f.region[:])
		_, _ = out.Write(b[:])
	}

	err := out.Flush()
	if err == nil {
		err = zipped.Close()
	}

	if err != nil {
		return fmt.Errorf("write fixes: %w", err)
	}

	return nil
}

// read reads what write wrote, of kind, limit fixes at most. A record
// that isn't a fix, as the file may be damaged, is skipped; a file
// without any is an error, as is one cut short. No more than limit
// records are unzipped, fixes or not: a file that unzips to far more,
// damaged or made so, isn't read to its end.
func read(r io.Reader, kind Kind, limit int) ([]Fix, error) {
	unzipped, err := gzip.NewReader(r)
	if err != nil {
		return nil, fmt.Errorf("read fixes: %w", err)
	}

	defer func() { _ = unzipped.Close() }()

	buffered := bufio.NewReader(io.LimitReader(unzipped, int64(len(magic))+int64(limit)*record))

	head := make([]byte, len(magic))

	_, err = io.ReadFull(buffered, head)
	if err != nil || string(head) != magic {
		return nil, errNotFixes
	}

	var (
		out []Fix
		b   [record]byte
	)

	for len(out) < limit {
		_, err = io.ReadFull(buffered, b[:])
		if errors.Is(err, io.EOF) {
			break
		}

		if err != nil {
			return nil, fmt.Errorf("read fixes: %w", err)
		}

		if f, ok := fixOf(b[:], kind); ok {
			out = append(out, f)
		}
	}

	if len(out) == 0 {
		return nil, errNoFixes
	}

	return out, nil
}

// fixOf is the fix of kind of a record, if it is one.
func fixOf(b []byte, kind Kind) (Fix, bool) {
	var lat, lon int32

	_, _ = binary.Decode(b[latAt:], binary.LittleEndian, &lat)
	_, _ = binary.Decode(b[lonAt:], binary.LittleEndian, &lon)

	return New(kind, cString(b[identAt:regionAt]), cString(b[regionAt:record]),
		float64(lat)/unitsPerDegree, float64(lon)/unitsPerDegree)
}

// cString is b up to its first NUL.
func cString(b []byte) string {
	s, _, _ := bytes.Cut(b, []byte{0})

	return string(s)
}
