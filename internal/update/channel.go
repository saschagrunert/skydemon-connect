// Package update keeps SkyDemonConnect up to date by itself: it asks
// GitHub for the latest release, or the latest build of main, downloads
// its zip, checks it against the release's SHA256SUMS, signed with the
// app's key, and extracts it next to the exe, for the app to swap in
// while MSFS isn't running. See Updater, and Installer, which swaps it in,
// starts the new version, see StartChild, waits for it to confirm that it
// runs, and puts the old files back if it doesn't.
package update

import (
	"errors"
	"fmt"
	"strings"
)

// Channel is what the app updates to.
type Channel int

const (
	// Releases is GitHub's latest release, of a v* tag without a
	// hyphen: no pre-release.
	Releases Channel = iota
	// Unstable is the latest build of main: CI publishes each as a
	// pre-release of the tag unstable-<version>, and deletes the older.
	Unstable
	// Off updates nothing.
	Off
)

// errChannel is a channel that isn't one.
var errChannel = errors.New("is releases, unstable or off")

// Channels are the channels, in the order the menu lists them.
func Channels() []Channel { return []Channel{Releases, Unstable, Off} }

// ParseChannel parses a channel's name, as String gives it, in any case.
func ParseChannel(s string) (Channel, error) {
	for _, c := range Channels() {
		if strings.EqualFold(strings.TrimSpace(s), c.String()) {
			return c, nil
		}
	}

	return Off, fmt.Errorf("%q %w", s, errChannel)
}

// String is the channel's name in the settings: releases, unstable or
// off.
func (c Channel) String() string {
	switch c {
	case Releases:
		return "releases"
	case Unstable:
		return "unstable"
	case Off:
	}

	return "off"
}

// Title is the channel's name as the settings window's Channel choice
// and the update balloons show it: Releases, Unstable or Off.
func (c Channel) Title() string {
	s := c.String()

	return strings.ToUpper(s[:1]) + s[1:]
}
