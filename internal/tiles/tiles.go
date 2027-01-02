// Package tiles reads and writes the files the planner's page has of parts of
// the world, those of packages airspace and peaks: gzipped, each with what it is
// in front, and its lists with how long they are.
package tiles

import (
	"bytes"
	"compress/gzip"
	"encoding/binary"
	"errors"
	"fmt"
	"io"

	"github.com/saschagrunert/skydemon-connect/internal/terrain"
)

const (
	// cornerBytes are a tile's corner behind what a file is, a byte for its
	// latitude and one for its longitude, in terrain.Degrees.
	cornerBytes = 2
	// mostBytes is more than a file has, and mostList more than any list in it.
	mostBytes = 16 << 20
	mostList  = 1 << 20
)

var (
	// ErrFormat is a file that isn't one of them, or a damaged one.
	ErrFormat = errors.New("no such file, or a damaged one")
	// ErrValue is a value in it that can't be.
	ErrValue = errors.New("a value that is none")
)

// Start is a file of c's tile, called magic, with nothing in it yet.
func Start(magic string, c terrain.Corner) []byte {
	return append([]byte(magic),
		byte(c.Lat/terrain.Degrees), byte(c.Lon/terrain.Degrees)) //nolint:gosec // -9 to 8
}

// Text adds a text.
func Text(raw []byte, text string) []byte {
	return append(binary.AppendUvarint(raw, uint64(len(text))), text...)
}

// Zip is a file as it is stored.
func Zip(raw []byte) ([]byte, error) {
	var out bytes.Buffer

	zipped, err := gzip.NewWriterLevel(&out, gzip.BestCompression)
	if err != nil {
		return nil, fmt.Errorf("gzip: %w", err)
	}

	_, err = zipped.Write(raw)

	err = errors.Join(err, zipped.Close())
	if err != nil {
		return nil, fmt.Errorf("gzip: %w", err)
	}

	return out.Bytes(), nil
}

// Open is the corner of a file called magic, and what is in it: gzipped or not,
// as a browser may have ungzipped it already.
func Open(magic string, data []byte) (terrain.Corner, *Reader, error) {
	raw := data

	if !bytes.HasPrefix(data, []byte(magic)) {
		zipped, err := gzip.NewReader(bytes.NewReader(data))
		if err != nil {
			return terrain.Corner{}, nil, fmt.Errorf("gzip: %w", err)
		}

		raw, err = io.ReadAll(io.LimitReader(zipped, mostBytes))
		if err != nil {
			return terrain.Corner{}, nil, fmt.Errorf("gzip: %w", err)
		}
	}

	rest, ok := bytes.CutPrefix(raw, []byte(magic))
	if !ok || len(rest) < cornerBytes {
		return terrain.Corner{}, nil, ErrFormat
	}

	corner := terrain.Corner{
		Lat: int(int8(rest[0])) * terrain.Degrees, //nolint:gosec // as Start has it
		Lon: int(int8(rest[1])) * terrain.Degrees, //nolint:gosec // as Start has it
	}

	return corner, &Reader{rest: rest[cornerBytes:], err: nil}, nil
}

// Reader reads a file from its start on. After an error all it reads is 0.
type Reader struct {
	rest []byte
	err  error
}

// Fail has r read nothing more for an error, of which End tells the first.
func (r *Reader) Fail(err error) {
	if r.err == nil {
		r.err = err
	}

	r.rest = nil
}

// Failed reports whether there was an error.
func (r *Reader) Failed() bool { return r.err != nil }

// End is the first error, or one where more follows.
func (r *Reader) End() error {
	if r.err == nil && len(r.rest) > 0 {
		return ErrFormat
	}

	return r.err
}

// Number reads one that binary.AppendVarint has written.
func (r *Reader) Number() int {
	v, n := binary.Varint(r.rest)
	if n <= 0 || v != int64(int32(v)) { //nolint:gosec // that it is one is asked
		r.Fail(ErrFormat)

		return 0
	}

	r.rest = r.rest[n:]

	return int(v)
}

// Count is how long a list is, as binary.AppendUvarint has written it: no longer
// than what is left, a byte for each at least.
func (r *Reader) Count() int {
	v, n := binary.Uvarint(r.rest)
	if n <= 0 || v > uint64(min(len(r.rest), mostList)) {
		r.Fail(ErrFormat)

		return 0
	}

	r.rest = r.rest[n:]

	return int(v) //nolint:gosec // as many as there are bytes at most
}

// Bytes are the next n.
func (r *Reader) Bytes(n int) []byte {
	if len(r.rest) < n {
		r.Fail(ErrFormat)

		return make([]byte, n)
	}

	out := r.rest[:n]
	r.rest = r.rest[n:]

	return out
}

// Text reads what Text has written.
func (r *Reader) Text() string { return string(r.Bytes(r.Count())) }
