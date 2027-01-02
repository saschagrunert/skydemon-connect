//go:build windows

package win

import (
	"regexp"
	"testing"
)

// Windows tells its version.
func TestVersion(t *testing.T) {
	t.Parallel()

	if got := Version(); !regexp.MustCompile(`^Windows 1[01], build \d{5,}$`).MatchString(got) {
		t.Errorf("version %q", got)
	}
}
