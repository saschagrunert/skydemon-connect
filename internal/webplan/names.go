package webplan

import (
	"path"
	"slices"
	"strings"
	"unicode"

	"github.com/saschagrunert/skydemon-connect/internal/aircraft"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

// simOnly is in the name of every file made of a SimBrief plan.
const simOnly = "(SimBrief, sim only)"

// maxName is how long the first part of a file's name gets, and maxLast
// the last, in bytes: Android's most is 255 for all of it.
const (
	maxName = 120
	maxLast = 60
)

// fileName is the name of a file, first and, unless it is empty, last after
// it, with its extension ext, e.g. ".flightplan": as Windows, Android and
// iOS take it. A long first is cut, so that the last is always there.
func fileName(first, last, ext string) string {
	name := namePart(first, maxName)

	// Windows has some for devices, also with an extension.
	device, _, _ := strings.Cut(name, ".")
	if name == "" || fileio.Reserved(strings.TrimSpace(device)) {
		name = strings.TrimSpace("SkyDemon " + name)
	}

	if last = namePart(last, maxLast); last != "" {
		name += " " + last
	}

	return name + ext
}

// namePart is s, at most n bytes of it, without what a file's name can't
// have, nor a dot or a space at its start or end: Windows drops one there,
// and others hide a file whose name starts with a dot.
func namePart(s string, n int) string {
	s = strings.Map(func(r rune) rune {
		switch {
		case strings.ContainsRune(`/\:*?"<>|`, r):
			return '-'
		case unicode.IsSpace(r):
			return ' '
		case aircraft.Invisible(r):
			return -1
		}

		return r
	}, s)

	return strings.Trim(prose.CutBytes(prose.OneLineAll(s), n), " .")
}

// baseName is a file's name without the extension of a file SkyDemon or
// SimBrief saves, and without those a mail or a phone gave it after that,
// e.g. "EDKB-EDFE.flightplan.xml" or ".flightplan.txt".
func baseName(name string) string {
	for {
		n := len(name) - len(path.Ext(name))
		if n == 0 || !slices.Contains(
			[]string{routeExt, aircraftExt, ".json", ".xml", ".txt"}, strings.ToLower(name[n:])) {
			return name
		}

		name = name[:n]
	}
}
