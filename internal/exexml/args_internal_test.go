package exexml

import (
	"slices"
	"testing"
)

// Entries as written by hand, or by older versions, split as Go's runtime
// splits the command line MSFS starts the app with.
func TestSplitArgs(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		line string
		want []string
	}{
		{"", nil},
		{"-auto", []string{"-auto"}},
		{" \t-auto  -no-route ", []string{"-auto", "-no-route"}},
		{"-auto -udp=127.0.0.1,192.168.1.23", []string{"-auto", "-udp=127.0.0.1,192.168.1.23"}},
		{`-auto "-name=My Sim"`, []string{"-auto", "-name=My Sim"}},
		{`-auto -name="My Sim"`, []string{"-auto", "-name=My Sim"}},
		{`-auto -name "My Sim"`, []string{"-auto", "-name", "My Sim"}},
		{`"-routes=D:\My Routes\\"`, []string{`-routes=D:\My Routes\`}},
		{`-routes=D:\Routes\ x`, []string{`-routes=D:\Routes\`, "x"}},
		{`"-name=a\"b"`, []string{`-name=a"b`}},
		{`"-name=a""b"`, []string{`-name=a"b`}},
		{`"-name=a""b c"`, []string{`-name=a"b`, "c"}},
		{`-name=""`, []string{"-name="}},
	} {
		if got := SplitArgs(tc.line); !slices.Equal(got, tc.want) {
			t.Errorf("%s: %q, want %q", tc.line, got, tc.want)
		}
	}
}
