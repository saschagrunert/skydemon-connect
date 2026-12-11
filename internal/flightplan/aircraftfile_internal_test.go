package flightplan

import (
	"errors"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

// An aircraft file larger than maxAircraftFile is too large, rather than
// cut short and read as broken XML.
func TestReadAircraftTooLarge(t *testing.T) {
	t.Parallel()

	big := `<Aircraft Name="` + strings.Repeat("x", maxAircraftFile) + `" />`
	dir := fstest.MapFS{"Big.aircraft": {Data: []byte(big)}}

	_, err := readAircraft(dir, "Big.aircraft")
	if !errors.Is(err, fileio.ErrTooBig) {
		t.Errorf("too large: %v", err)
	}
}
