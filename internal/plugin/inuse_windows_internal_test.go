//go:build windows

package plugin

import (
	"syscall"
	"testing"
)

// A folder open in another program for a moment, as a check of a copy
// run as administrator tells, isn't a refusal: the update waits, to be
// tried again.
func TestInstallInUse(t *testing.T) {
	t.Parallel()

	inUse := syscall.Errno(32)

	for _, tc := range []struct {
		name   string
		owners func(community string) *Owners
	}{
		{"whether it is a link", func(c string) *Owners {
			return &Owners{
				Linked: func(p string) (bool, error) { return false, errIf(p == c, inUse) },
				Others: noOthers,
				Above:  noOthers,
			}
		}},
		{"who may replace it", func(c string) *Owners {
			return &Owners{
				Linked: func(string) (bool, error) { return false, nil },
				Others: func(p string) ([]string, error) { return nil, errIf(p == c, inUse) },
				Above:  noOthers,
			}
		}},
	} {
		user, community := msfs(t)

		r := installOf([]string{user}, "v1.0.0", testToken, true, tc.owners(community))
		if len(r) != 1 || r[0].Err == nil || r[0].Refused != nil || !r[0].Pending() {
			t.Errorf("%s: %+v", tc.name, r)
		}
	}
}
