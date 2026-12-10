package main

import (
	"path/filepath"
	"strings"
)

// What is told of an exe, or its folder, that other users of the PC may
// change, see exposure: started by MSFS run as administrator, the exe
// runs as administrator, so that what they put in its place would too.
const (
	// exposedOffText is why Check for updates now and the settings
	// window's Channel choice are greyed out in a copy run as
	// administrator from such a folder.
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
		`your profile, e.g. %LOCALAPPDATA%\Programs\SkyDemonConnect, and tick Start with ` +
		"MSFS there, or make the folder yours alone: see Run as administrator in the " +
		"reference.\n\nWho may change it: "
)

// access tells exposure of a path who else but this user, the
// Administrators group and SYSTEM may change it, or move it, and whether
// it is a link.
type access struct {
	// change names who may change the exe, or its folder, as
	// win.OthersWhoCanChange does.
	change func(path string) ([]string, error)
	// move names who may move a folder above the exe's, or what is in it,
	// and put another in its place, as win.OthersWhoCanMove does.
	move func(path string) ([]string, error)
	// linked tells whether a folder is a link, e.g. a junction, as
	// fileio.IsLink does.
	linked func(path string) (bool, error)
}

// exposure is who else but this user, the Administrators group and
// SYSTEM may change exe, or its folder, or swap either for their own, as
// a tells of each, e.g.
// `D:\SkyDemonConnect: S-1-5-11 (NT AUTHORITY\Authenticated Users)`; ""
// for none, or without exe's path. A folder above may be moved, or the
// one on the way in it, e.g. D:\Games, which inherits "Authenticated
// Users: Modify" from D:\, and another put in its place: so each folder
// up to the drive's root is asked too, and none on the way may be a
// link. One a can't tell of counts as one they may change, with why.
func exposure(exe string, a access) string {
	if !filepath.IsAbs(exe) {
		return ""
	}

	var parts []string

	tell := func(p string, who []string, err error) {
		switch {
		case err != nil:
			parts = append(parts, p+": can't tell ("+err.Error()+")")
		case len(who) > 0:
			parts = append(parts, p+": "+strings.Join(who, ", "))
		}
	}

	dir := filepath.Dir(exe)
	for _, p := range []string{dir, exe} {
		who, err := a.change(p)
		tell(p, who, err)
	}

	for p := dir; ; p = filepath.Dir(p) {
		link, err := a.linked(p)
		if link {
			parts = append(parts, p+": a link")
		}

		tell(p, nil, err)

		if filepath.Dir(p) == p {
			break
		}

		who, err := a.move(filepath.Dir(p))
		tell(filepath.Dir(p), who, err)
	}

	return strings.Join(parts, "; ")
}

// elevatedExposure is exposure of the copy of exe run as administrator,
// or that can't tell whether it is, as elevated tells, see
// win.ElevatedOrUnknown; "" for any other, which runs with its user's
// rights only.
func elevatedExposure(exe string, elevated bool, a access) string {
	if !elevated {
		return ""
	}

	return exposure(exe, a)
}

// exposedOff turns the updates of a off for this run, as others may
// change the exe's folder, see exposure: the updater would write, run
// and delete there as administrator.
func (a *appUpdate) exposedOff() {
	a.u, a.unusable = nil, exposedOffText
}
