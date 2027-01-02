package main

import (
	"errors"
	"fmt"
	"net"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/foreflight"
	"github.com/saschagrunert/skydemon-connect/internal/settingsfile"
	"github.com/saschagrunert/skydemon-connect/internal/targets"
)

// The settings window's checks of what is typed in its fields, and the
// tablet field's text.

var (
	errTabletAuto = errors.New("don't add a tablet to auto: it then gets every position " +
		"twice; give the tablet alone, or leave the field empty for auto")
	errNoTarget  = errors.New("give the tablet's IP address or host name")
	errNotFull   = errors.New(`give the folder's full path, e.g. D:\SkyDemon\Routes`)
	errNotAnAddr = errors.New("isn't a device's IP address or host name, e.g. 192.168.1.23")
	errAutoPort  = errors.New(`"auto" takes no port; leave the field empty for auto`)
)

// sendingText says where positions go, to the tablet text, see udpFor.
func sendingText(text string) string {
	value := udpFor(text)

	switch {
	case value == targets.Auto:
		return "Sending to this PC and every local network"
	case isThisPC(value):
		return "Sending to this PC only"
	case strings.EqualFold(value, strings.TrimSpace(text)):
		return "Sending to " + value
	}

	return "Sending to " + strings.TrimSpace(text) + " and this PC"
}

// udpFor is the -udp of the tablet text typed: auto without one, this PC
// and the tablet with one, this PC alone for it, a list, e.g. with ports,
// as it is, and auto in any case as auto.
func udpFor(text string) string {
	text = strings.TrimSpace(text)

	switch {
	case text == "":
		return targets.Auto
	case isAuto(text) && !strings.Contains(text, ","):
		return strings.ToLower(text)
	case strings.Contains(text, ",") || isThisPC(text):
		return text
	}

	return thisPC + "," + text
}

// tabletOf is the tablet's address of a -udp value, as udpFor makes it,
// "" for auto, and the value as it is otherwise.
func tabletOf(value string) string {
	value = strings.TrimSpace(value)
	if value == "" || isAuto(value) {
		return ""
	}

	first, rest, ok := strings.Cut(value, ",")
	first = strings.TrimSpace(first)

	if ok && !strings.Contains(rest, ",") && isThisPC(first) {
		return strings.TrimSpace(rest)
	}

	return value
}

// tabletAlone reports whether a -udp value sends to one target that isn't
// this PC: the tablet's field looks the same with this PC, see tabletOf.
func tabletAlone(value string) bool {
	value = strings.TrimSpace(value)

	return value != "" && !strings.Contains(value, ",") && !isAuto(value) &&
		!isLoopback(value)
}

// isLoopback reports whether a -udp target is this PC, by its name or an
// address of its own alone, with any port or without: also another
// program's here.
func isLoopback(target string) bool {
	host, _, _ := strings.Cut(target, ":")

	return strings.EqualFold(host, "localhost") || net.ParseIP(host).IsLoopback()
}

// isThisPC reports whether a -udp target is this PC's address, with the
// port or without.
func isThisPC(target string) bool {
	return target == thisPC || target == thisPC+":"+strconv.Itoa(foreflight.Port)
}

// isAuto reports whether a -udp target is auto, with a port or not.
func isAuto(target string) bool {
	t := strings.ToLower(strings.TrimSpace(target))

	return t == targets.Auto || strings.HasPrefix(t, targets.Auto+":")
}

// checkTablet says what is wrong with the tablet text typed, nil for
// nothing: auto may not come with others, as the tablet would get every
// position twice, and the list must send somewhere.
func checkTablet(text string) error {
	value := udpFor(text)

	list := strings.Split(value, ",")
	if len(list) > 1 && slices.ContainsFunc(list, isAuto) {
		return errTabletAuto
	}

	spec, err := targets.Parse(value, foreflight.Port)

	switch {
	case err != nil && slices.ContainsFunc(list, isAuto):
		return errAutoPort
	case err != nil:
		return fmt.Errorf("%q %w", strings.TrimSpace(text), errNotAnAddr)
	}

	if spec.Empty() {
		return errNoTarget
	}

	return nil
}

// uncheckedText says a routes folder couldn't be checked in time.
const uncheckedText = "not checked as it didn't answer in time"

// folderWait is how long checkFolder waits for a folder's check: one on
// a server that doesn't answer, e.g. a share of a PC switched off, would
// else hold the box, and with it the tray, until Windows gives up.
const folderWait = 2 * time.Second

// typedFolder is the routes folder text typed: without the quotes
// Explorer's Copy as path gives it, nor spaces around, also inside them.
func typedFolder(text string) string {
	return strings.TrimSpace(settingsfile.Unquote(text))
}

// checkFolder says what is wrong with a routes folder typed, nil for
// nothing: it must be a full path of a folder there, as isFolder tells,
// or "", spaces around left out. A folder isFolder doesn't tell of
// within wait is taken, and reported unchecked.
func checkFolder(text string, isFolder func(string) error, wait time.Duration) (bool, error) {
	text = strings.TrimSpace(text)
	if text == "" {
		return false, nil
	}

	if !filepath.IsAbs(text) {
		return false, errNotFull
	}

	checked := make(chan error, 1)

	go func() { checked <- isFolder(text) }()

	select {
	case err := <-checked:
		return false, err
	case <-time.After(wait):
		return true, nil
	}
}
