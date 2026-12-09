//go:build !windows

package main

import (
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/testutil"
)

// Outside Windows a COM port is a file, so NMEA output can be opened.
func TestOpenOutputsSerialFile(t *testing.T) {
	t.Parallel()

	outs, err := openOutputs(
		flags(t, "-udp", "auto", "-com", filepath.Join(t.TempDir(), "nmea.txt")),
		testutil.Log(t),
	)
	if err != nil {
		t.Fatal(err)
	}
	defer outs.shutdown(&sync.WaitGroup{}, nil, testutil.Log(t))

	if outs.Serial == nil || outs.UDP == nil {
		t.Errorf("serial %v, udp %v", outs.Serial, outs.UDP)
	}
}

// -com alone opens no UDP socket.
func TestOpenOutputsSerialOnly(t *testing.T) {
	t.Parallel()

	outs, err := openOutputs(
		flags(t, "-udp=", "-com", filepath.Join(t.TempDir(), "nmea.txt")),
		testutil.Log(t),
	)
	if err != nil {
		t.Fatal(err)
	}
	defer outs.shutdown(&sync.WaitGroup{}, nil, testutil.Log(t))

	if outs.Serial == nil || outs.UDP != nil {
		t.Errorf("serial %v, udp %v", outs.Serial, outs.UDP)
	}
}

// Without a Documents folder, and without -routes, there are no routes:
// the log says to set -routes, the forms that no server runs, and a
// warning that the routes aren't served.
// Not parallel: it unsets HOME, where Documents is outside Windows.
func TestRunRoutesNoDocuments(t *testing.T) {
	t.Setenv("HOME", "")

	l, out := testutil.Logger()
	links := testLinks(t, nil)

	runRoutesWith(t.Context(), flags(t), links, l, testEnv(nil, notRunning))

	links.server.mu.Lock()
	failed, srv := links.server.failed, links.server.srv
	links.server.mu.Unlock()

	if n := takeNotice(links.notices); !failed || srv != nil || n == nil || !n.warning ||
		n.text != noRoutesFolderText || !n.noEFB ||
		!strings.Contains(out.String(), "set -routes to SkyDemon's Routes folder") {
		t.Errorf("failed %v, server %v, told %+v, log:\n%s", failed, srv, n, out.String())
	}
}
