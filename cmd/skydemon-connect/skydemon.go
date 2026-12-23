package main

import (
	"errors"
	"fmt"
	"io/fs"
	"log"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/gdl90"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
	"github.com/saschagrunert/skydemon-connect/internal/win"
)

// skyDemonFile, in appDir, holds the UDP port and the process SkyDemon was
// last seen to listen with, e.g. "49002 SkyDemon.exe", see skyDemonWatch.
const skyDemonFile = "skydemon-port.txt"

// skyDemonEvery is how often a skyDemonWatch looks at most: seldom enough
// for what a look costs, and often enough for the EFB app's line to go
// soon after the pilot connected SkyDemon.
const skyDemonEvery = 5 * time.Second

// skyDemonIdle is how long a SkyDemon hasn't listened before that counts,
// on the ground as in the air: one just started may take a while to, and
// the pilot may end it just before the landing.
const skyDemonIdle = time.Minute

// skyDemonWatch tells the EFB app that the SkyDemon running on this PC
// isn't connected, which its UDP port shows: SkyDemon has no interface to
// ask. When it opens the port is documented nowhere, so only one seen to
// listen before, as skyDemonFile keeps it, and that doesn't now, isn't
// connected: a SkyDemon that always listens, or never, is never told of.
// Nor is one the pilot flew without, e.g. with SkyDemon on a tablet, until
// it listens again. It looks as the plugins ask, which they only do in a
// flight.
type skyDemonWatch struct {
	log *log.Logger
	// dir holds skyDemonFile, "" for none: what was seen is then known
	// until the exit.
	dir string
	// ports are those of this PC the positions go to, see
	// feed.Feed.PortsHere, flight the aircraft, see feed.Feed.Flight, and
	// processes those running.
	ports     func() []uint16
	flight    func() (position.Flight, bool)
	processes func() ([]win.UDPProcess, error)

	mu sync.Mutex
	// seen is skyDemonFile's line, "" for none.
	seen string
	// at is when it looked last, heard when it last found SkyDemon
	// listening, fine when it last found none to tell of, or started,
	// text what it told last, and said the line it logged last.
	at, heard, fine time.Time
	text, said      string
}

// newSkyDemonWatch looks for SkyDemon at the ports, with skyDemonFile in
// dir, which it reads, and flight as its field.
func newSkyDemonWatch(
	dir string,
	ports func() []uint16,
	flight func() (position.Flight, bool),
	l *log.Logger,
) *skyDemonWatch {
	s := &skyDemonWatch{
		log: l, dir: dir, ports: ports, flight: flight, processes: udpProcesses, fine: time.Now(),
	}

	if dir != "" {
		text, err := userfolders.ReadAppFile(filepath.Join(dir, skyDemonFile))
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			l.Printf("skydemon: %s: %v", skyDemonFile, err)
		}

		s.seen = userfolders.FirstLine(text)
	}

	return s
}

// notConnected is what the EFB app is told of a SkyDemon that isn't
// connected, "" for nothing.
func (s *skyDemonWatch) notConnected() string {
	s.mu.Lock()
	defer s.mu.Unlock()

	now := time.Now()
	if now.Sub(s.at) < skyDemonEvery {
		return s.text
	}

	text, line := s.look()
	if text == "" {
		s.fine = now
	}

	// Flown without it, open or closed, as the pilot may have closed it for
	// the line to go.
	if f, _ := s.flight(); s.seen != "" && f.AirborneAt.Sub(s.heard) >= skyDemonIdle {
		s.saw("")
		s.log.Print("skydemon: flown without SkyDemon: not told of until it listens")

		text = ""
	}

	if now.Sub(s.fine) < skyDemonIdle {
		text = ""
	}

	s.at, s.text = now, text

	if line != "" && line != s.said {
		s.said = line
		s.log.Print("skydemon: ", line)
	}

	return s.text
}

// look is what to tell now, and its line for the log, "" where nothing
// goes to this PC. Another program at a port is logged too: a SkyDemon of
// a name isSkyDemon doesn't know would show so.
func (s *skyDemonWatch) look() (string, string) {
	ports := s.ports()
	if len(ports) == 0 {
		return "", ""
	}

	processes, err := s.processes()
	if err != nil {
		return "", "can't tell whether SkyDemon listens: " + err.Error()
	}

	text, line, others := "", "no SkyDemon runs on this PC", ""

	for _, p := range processes {
		i := slices.IndexFunc(ports, func(port uint16) bool {
			return slices.Contains(p.Ports, port)
		})

		switch {
		case i >= 0 && isSkyDemon(p.Name):
			s.saw(skyDemonLine(ports[i], p.Name))
			s.heard = time.Now()

			return "", fmt.Sprintf("%s listens on UDP port %d", p.Name, ports[i])
		case i >= 0:
			others += fmt.Sprintf("; %s listens on UDP port %d", p.Name, ports[i])
		case isSkyDemon(p.Name) && text == "":
			text, line = s.missing(p.Name, ports)
		}
	}

	return text, line + others
}

// missing is look's of a SkyDemon, the process name, that listens on none
// of ports: told where it was seen to listen on one of them.
func (s *skyDemonWatch) missing(name string, ports []uint16) (string, string) {
	line := name + " doesn't listen on UDP port " +
		strings.ReplaceAll(strings.Trim(fmt.Sprint(ports), "[]"), " ", " or ")

	for _, port := range ports {
		if s.seen == skyDemonLine(port, name) {
			return notConnectedText(port), line + ", as it did before"
		}
	}

	return "", line + ", nor is it known to"
}

// saw keeps line, see skyDemonFile, "" to forget it, where it is new.
func (s *skyDemonWatch) saw(line string) {
	if line == s.seen {
		return
	}

	s.seen = line

	if s.dir == "" {
		return
	}

	err := userfolders.WriteAppFile(s.dir, skyDemonFile, line+"\n")
	if err != nil {
		s.log.Printf("skydemon: %s not saved: %v", skyDemonFile, err)
	}
}

// skyDemonLine is skyDemonFile's of port and the process name.
func skyDemonLine(port uint16, name string) string { return fmt.Sprintf("%d %s", port, name) }

// isSkyDemon reports whether name is that of a SkyDemon's process, not of
// SkyDemonConnect's own, also renamed, e.g. skydemon-connect (1).exe.
func isSkyDemon(name string) bool {
	name = strings.ToLower(name)

	return strings.Contains(name, "skydemon") && !strings.Contains(name, "connect")
}

// notConnectedText is what the EFB app's page shows of a SkyDemon last
// connected by port, with the words of SkyDemon's menu.
func notConnectedText(port uint16) string {
	device := "Connect to X-Plane"
	if port == gdl90.Port {
		device = "GDL90 Compatible"
	}

	return "SkyDemon isn't connected: Go Flying, " + device
}
