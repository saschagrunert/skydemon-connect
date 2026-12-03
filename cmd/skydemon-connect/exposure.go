package main

import (
	"path/filepath"
	"strings"
)

// What is told of an exe, or its folder, that other users of the PC may
// change, see exposure: started by MSFS run as administrator, the exe
// runs as administrator, so that what they put in its place would too.
const (
	// exposedOffText is why the Updates items are greyed out in a copy
	// run as administrator from such a folder.
	exposedOffText = "other users of this PC may change its folder"
	// exposedNote is told once in a balloon by such a copy.
	exposedNote = "Other users of this PC may change SkyDemonConnect's folder, and it runs " +
		`as administrator: updates are off, and the log is in %LOCALAPPDATA%\SkyDemonConnect. ` +
		"Move the folder into your profile."
	// exposedStartText is told after Start with MSFS added the entry of
	// such an exe, before the names of who may change it.
	exposedStartText = "SkyDemonConnect starts with MSFS now, but other users of this PC may " +
		"change it or its folder. If MSFS runs as administrator, SkyDemonConnect does too, " +
		"and what they put there would run as administrator: it then doesn't load " +
		"SimConnect.dll from there, nor update itself. Move the SkyDemonConnect folder into " +
		`your profile, e.g. %LOCALAPPDATA%\Programs\SkyDemonConnect, and click Start with ` +
		"MSFS there, or make the folder yours alone: see Run as administrator in the " +
		"reference.\n\nWho may change it: "
)

// exposure is who else but this user, the Administrators group and
// SYSTEM may change exe, or its folder, as others tells of each, e.g.
// `D:\SkyDemonConnect: S-1-5-11 (NT AUTHORITY\Authenticated Users)`; ""
// for none, or without exe's path. One others can't tell of counts as
// one they may change, with why.
func exposure(exe string, others func(path string) ([]string, error)) string {
	if !filepath.IsAbs(exe) {
		return ""
	}

	var parts []string

	for _, p := range []string{filepath.Dir(exe), exe} {
		who, err := others(p)

		switch {
		case err != nil:
			parts = append(parts, p+": can't tell ("+err.Error()+")")
		case len(who) > 0:
			parts = append(parts, p+": "+strings.Join(who, ", "))
		}
	}

	return strings.Join(parts, "; ")
}

// elevatedExposure is exposure of the copy of exe run as administrator,
// as elevated tells, or that can't tell whether it is; "" for any other,
// which runs with its user's rights only.
func elevatedExposure(
	exe string,
	elevated func() (bool, error),
	others func(path string) ([]string, error),
) string {
	is, err := elevated()
	if !is && err == nil {
		return ""
	}

	return exposure(exe, others)
}

// exposedOff turns the updates of a off for this run, as others may
// change the exe's folder, see exposure: the updater would write, run
// and delete there as administrator.
func (a *appUpdate) exposedOff() {
	a.u, a.unusable = nil, exposedOffText
}
