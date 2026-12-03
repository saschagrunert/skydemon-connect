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
	// installation.
	Later, Foreign, Ours, Unsure, Installed bool
	// Refused is the first Result.Refused, nil for none: the package
	// isn't, or wouldn't be, installed or updated by a copy run as
	// administrator, which doesn't try again.
	Refused error
}

// Summarize is the Summary of results, Install's.
func Summarize(results []Result) Summary {
	var (
		s              Summary
		found, foreign int
	)

	for _, r := range results {
		if r.found() {
			found++
		}

		if r.Foreign {
			foreign++
		}

		s.Later = s.Later || r.Pending()
		s.Installed = s.Installed || (r.Changed && r.Err == nil)

		if s.Refused == nil {
			s.Refused = r.Refused
		}
	}

	s.Foreign = found > 0 && foreign == found
	s.Ours = slices.ContainsFunc(results, func(r Result) bool {
		return r.Err == nil && !r.Foreign
	})
	s.Unsure = found > 0

	return s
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
