package position

import (
	"bufio"
	"compress/gzip"
	"errors"
	"fmt"
	"io"
	"math"
	"strconv"
	"strings"
)

// The sim's airports are kept between sessions as gzipped text, a line
// each: "EDDP 51.42390 12.23640". About 40,000 take a few hundred KB.
const (
	// airportFormat has five decimals of a degree, a metre or so.
	airportFormat = "%s %.5f %.5f\n"
	// maxAirportFile bounds what is read of a file: far more than the
	// whole world's airports take.
	maxAirportFile = 16 << 20
	airportFields  = 3
	maxLatDeg      = 90
	maxLonDeg      = 180
)

var errNoAirports = errors.New("no airports in the file")

// WriteAirports writes airports to w, compressed.
func WriteAirports(w io.Writer, airports []Airport) error {
	zipped := gzip.NewWriter(w)
	lines := bufio.NewWriter(zipped)

	for _, a := range airports {
		_, _ = fmt.Fprintf(lines, airportFormat, a.Ident, a.Lat, a.Lon)
	}

	err := lines.Flush()
	if err != nil {
		return fmt.Errorf("write airports: %w", err)
	}

	err = zipped.Close()
	if err != nil {
		return fmt.Errorf("write airports: %w", err)
	}

	return nil
}

// ReadAirports reads what WriteAirports wrote. Lines that aren't an airport
// are skipped; a file without any is an error.
func ReadAirports(r io.Reader) ([]Airport, error) {
	unzipped, err := gzip.NewReader(r)
	if err != nil {
		return nil, fmt.Errorf("read airports: %w", err)
	}

	defer func() { _ = unzipped.Close() }()

	var out []Airport

	scanner := bufio.NewScanner(io.LimitReader(unzipped, maxAirportFile))
	for scanner.Scan() {
		if a, ok := airportLine(scanner.Text()); ok {
			out = append(out, a)
		}
	}

	err = scanner.Err()
	if err != nil {
		return nil, fmt.Errorf("read airports: %w", err)
	}

	if len(out) == 0 {
		return nil, errNoAirports
	}

	return out, nil
}

// airportLine is an airport of a line "EDDP 51.42390 12.23640", with a code
// as the sim gives them, as the file may be another's or damaged.
func airportLine(line string) (Airport, bool) {
	f := strings.Fields(line)
	if len(f) != airportFields || !IsIdent(f[0]) {
		return Airport{}, false
	}

	lat, latErr := strconv.ParseFloat(f[1], 64)
	lon, lonErr := strconv.ParseFloat(f[2], 64)

	// NaN fails every comparison.
	if latErr != nil || lonErr != nil || !(math.Abs(lat) <= maxLatDeg) ||
		!(math.Abs(lon) <= maxLonDeg) {
		return Airport{}, false
	}

	return Airport{Ident: f[0], Lat: lat, Lon: lon}, true
}
