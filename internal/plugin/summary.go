package plugin

import (
	"errors"
	"io/fs"
	"path/filepath"
	"slices"
)

// Summary is what Install's results tell together.
type Summary struct {
	// Later: an update was left for later, or failed, see Result.Pending.
	// Foreign: in each installation found another package of the name, or
	// a link, was left alone, so that whatever MSFS runs isn't
	// SkyDemonConnect's own. Ours: SkyDemonConnect's package is in at
	// least one installation, installed, up to date or to be updated.
	// Unsure: a Community folder was looked into, e.g. one an update
	// failed in, which may have left the older package, or one that holds
	// another package of the name, or its package couldn't be looked at.
	// Installed: a package was installed or replaced, in at least one
	// installation. Current: each installation that can run the plugin
	// holds this package, up to date, with nothing left, failed or
	// refused in any, see allCurrent.
	// Missing: MSFS was found, but none of its installations has the
	// plugin, see Result.Missing.
	Later, Foreign, Ours, Unsure, Installed, Current, Missing bool
	// Refused is the first Result.Refused, nil for none: the package
	// isn't, or wouldn't be, installed or updated by a copy run as
	// administrator, which doesn't try again.
	Refused error
}

// Summarize is the Summary of results, Install's.
func Summarize(results []Result) Summary {
	var s Summary

	for _, r := range results {
		s.Later = s.Later || r.Pending()
		s.Installed = s.Installed || (r.Changed && r.Err == nil)

		if s.Refused == nil {
			s.Refused = r.Refused
		}
	}

	found := count(results, Result.found)
	missing := count(results, func(r Result) bool { return r.Missing })

	s.Foreign = found > 0 && found == count(results, func(r Result) bool { return r.Foreign })
	s.Missing = missing > 0 && missing == len(results)
	s.Ours = slices.ContainsFunc(results, func(r Result) bool {
		return r.Err == nil && !r.Foreign
	})
	s.Unsure = found > 0
	s.Current = allCurrent(results)

	return s
}

// count is how many of results is says.
func count(results []Result, is func(Result) bool) int {
	n := 0

	for _, r := range results {
		if is(r) {
			n++
		}
	}

	return n
}

// allCurrent reports whether each installation that can run the plugin,
// at least one, holds this package, up to date: none failed, was
// refused, holds another, or an older one. One without a UserCfg.opt,
// or without a packages folder in it, e.g. left from an MSFS
// uninstalled, runs none; one whose UserCfg.opt can't be read may.
func allCurrent(results []Result) bool {
	counted := 0

	for _, r := range results {
		switch {
		case r.Community == "" && (errors.Is(r.Err, fs.ErrNotExist) ||
			errors.Is(r.Err, errNoPackagesPath)):
			continue
		case r.Err != nil || r.Foreign || r.Outdated || r.Refused != nil:
			return false
		}

		counted++
	}

	return counted > 0
}

// Pending reports whether r leaves more to do: an update left for later,
// a write that failed, or a package that couldn't be looked at, not a
// package refused, nor a change a copy run as administrator refused,
// which trying again won't make.
func (r Result) Pending() bool {
	switch {
	case r.Refused != nil:
		return false
	case r.Err != nil:
		return r.Changed || r.unknownPackage()
	}

	return r.Outdated
}

// found reports whether r tells what its Community folder holds, or that
// it may hold the plugin.
func (r Result) found() bool {
	return r.Err == nil || r.Changed || r.Foreign || r.unknownPackage()
}

// unknownPackage reports whether r is of a Community folder that may hold
// the plugin, whose package couldn't be looked at, e.g. as access was
// denied, as its error's path tells. A Community folder that can't be
// read, isn't there or isn't a folder holds none; a package refused is
// known.
func (r Result) unknownPackage() bool {
	pathErr, ok := errors.AsType[*fs.PathError](r.Err)
	if !ok || r.Community == "" || r.Changed || r.Foreign {
		return false
	}

	pkg := filepath.Join(r.Community, Name)
	rel, err := filepath.Rel(pkg, pathErr.Path)

	return err == nil && filepath.IsLocal(rel)
}
