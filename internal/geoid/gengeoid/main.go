// Command gengeoid makes the table of package geoid of EGM96's 15 minute
// grid as GeographicLib has it, geoids/egm96-15.pgm of egm96-15.zip, from
// https://sourceforge.net/projects/geographiclib/files/geoids-distrib/:
//
//	go run ./internal/geoid/gengeoid egm96-15.pgm internal/geoid/egm96.bin
//
// It keeps each fourth value of each fourth row, one a degree, in whole
// metres. It takes that one file only, by its SHA-256.
package main

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	"os"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

const (
	// args is the program's name, the grid and the table.
	args      = 3
	exitUsage = 2
	// sourceSHA256 is egm96-15.pgm's, of 2009-08-29.
	sourceSHA256 = "2a12f13b6df65cdea52432c7fa1b43f34b007148eb817bf032af5af710905caa"
	maxSource    = 4 << 20
)

// The grid, as its header has it: 16 bits a value, most significant byte
// first, in rows from 90° N to 90° S, each from 0° east. A value is
// offsetM, plus its number of stepM.
const (
	rows       = 181 // of the table
	cols       = 360
	perDegree  = 4
	valueBytes = 2
	rowBytes   = cols * perDegree * valueBytes
	gridBytes  = ((rows-1)*perDegree + 1) * rowBytes
	offsetM    = -108
	stepM      = 0.003
)

var errSource = errors.New("not the egm96-15.pgm this is made for")

func main() {
	if len(os.Args) != args {
		_, _ = fmt.Fprintln(os.Stderr, "usage: gengeoid <egm96-15.pgm> <egm96.bin>")

		os.Exit(exitUsage)
	}

	err := run(os.Args[1], os.Args[2])
	if err != nil {
		_, _ = fmt.Fprintln(os.Stderr, "gengeoid:", err)

		os.Exit(1)
	}
}

// run writes to out the table of the grid at source.
func run(source, out string) error {
	pgm, err := fileio.ReadFileAtMost(source, maxSource)
	if err != nil {
		return fmt.Errorf("read: %w", err)
	}

	if sum := sha256.Sum256(pgm); hex.EncodeToString(sum[:]) != sourceSHA256 {
		return fmt.Errorf("%s: %w: SHA-256 %x", source, errSource, sum)
	}

	err = fileio.Write(out, table(pgm))
	if err != nil {
		return fmt.Errorf("write: %w", err)
	}

	return nil
}

// table is the table of pgm, whose grid is at its end.
func table(pgm []byte) []byte {
	grid := pgm[len(pgm)-gridBytes:]
	out := make([]byte, 0, rows*cols)

	for row := range rows {
		for col := range cols {
			v := binary.BigEndian.Uint16(grid[row*perDegree*rowBytes+col*perDegree*valueBytes:])
			// EGM96 is from -107 to 85 m.
			m := int8(math.Round(offsetM + stepM*float64(v)))
			out = append(out, byte(m)) //nolint:gosec // two's complement on purpose
		}
	}

	return out
}
