package main

import (
	"errors"
	"flag"
	"fmt"
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/settingsfile"
)

// Start with MSFS writes -auto alone to exe.xml: the options this copy
// was started with, and those of the entries it replaces, go into the
// settings first, see saveOptions, so that MSFS's start runs as this one
// does. Start with Windows saves this copy's the same way.

// entryOptions are the options of an exe.xml entry's command line that
// the settings can hold, unless at their default, as Start with MSFS
// passed them on; and those that don't work, as the line has them,
// e.g. "-nope", "-udp" without its value or an empty "-udp=", which the
// settings would leave out at each start, with why, joined. The others
// are read all the same: MSFS's start of the entry fails on any of them.
func entryOptions(line string) ([]settingsfile.Setting, []string, error) {
	set, local := newFlags()

	var (
		dropped []string
		errs    []error
	)

	for _, option := range optionArgs(exexml.SplitArgs(line), set) {
		// A local option isn't saved anyway, read or not.
		if strings.HasPrefix(option[0], "-") && local[optionName(option[0])] {
			continue
		}

		err := checkOption(option)
		if err == nil {
			err = set.Parse(option)
		}

		if err != nil {
			dropped = append(dropped, strings.Join(option, " "))
			errs = append(errs, err)
		}
	}

	var out []settingsfile.Setting

	set.Visit(func(f *flag.Flag) {
		if f.Value.String() != f.DefValue {
			out = append(out, settingsfile.Setting{Name: f.Name, Value: f.Value.String()})
		}
	})

	return out, dropped, errors.Join(errs...)
}

var errNotOption = errors.New("isn't an option")

// checkOption is what is wrong with option, one of optionArgs, by itself,
// as a start with it alone would tell.
func checkOption(option []string) error {
	if !strings.HasPrefix(option[0], "-") {
		return fmt.Errorf("%q %w", option[0], errNotOption)
	}

	_, _, err := parseFlags(option)
	if errors.Is(err, flag.ErrHelp) {
		return err
	}

	// Without parseFlags' own "parse flags: ".
	return errors.Unwrap(err)
}

// optionArgs are args split into their options, as set would read them:
// each with its value, if it takes the next arg; an arg that is none
// alone.
func optionArgs(args []string, set *flag.FlagSet) [][]string {
	var out [][]string

	for i := 0; i < len(args); i++ {
		option := []string{args[i]}

		_, dashed := strings.CutPrefix(args[i], "-")
		_, _, inline := strings.Cut(args[i], "=")

		f := set.Lookup(optionName(args[i]))
		if dashed && !inline && f != nil && !isBoolFlag(f) && i+1 < len(args) {
			i++
			option = append(option, args[i])
		}

		out = append(out, option)
	}

	return out
}

// optionName is the name of the option arg, "-name=value" or "--name",
// without its dashes and value.
func optionName(arg string) string {
	name, _, _ := strings.Cut(strings.TrimPrefix(strings.TrimPrefix(arg, "-"), "-"), "=")

	return name
}

// startedOptions reports whether this copy was started with options the
// settings can hold, at their default or not, see config.defaults.
func (s *liveSettings) startedOptions() bool {
	return len(s.started.passOn)+len(s.started.defaults) > 0
}

// optionsSaved reports whether the settings hold the options this copy
// was started with, as Start with MSFS saves them; without a folder for
// them, or without any, they count as saved, the settings not read; and
// while the settings can't be read, as whether they hold them isn't
// known: the window says the file can't be read, see unreadableNote, and
// ticking saves nothing until it can be.
func (s *liveSettings) optionsSaved() bool {
	if s.dir == "" || !s.startedOptions() {
		return true
	}

	values, _, err := readSettings(s.dir)
	if err != nil {
		return true
	}

	return s.savedIn(values)
}

// savedIn is optionsSaved of values, the settings read, nil for none or
// for a file that can't be read.
func (s *liveSettings) savedIn(values map[string]string) bool {
	return s.dir == "" || len(s.unsaved(values)) == 0
}

// unsaved are the options this copy was started with that values, the
// settings, don't have with the same value: of one given at its default,
// see config.defaults, only another value, as the settings without it
// have the default too, which saving it removes.
func (s *liveSettings) unsaved(values map[string]string) []settingsfile.Setting {
	var saves []settingsfile.Setting

	for _, o := range s.started.passOn {
		st := settingsfile.OfOption(o)
		if v, ok := values[st.Name]; !ok || !sameValue(st.Name, v, st.Value) {
			saves = append(saves, st)
		}
	}

	for _, o := range s.started.defaults {
		st := settingsfile.OfOption(o)
		if v, ok := values[st.Name]; ok && !sameValue(st.Name, v, st.Value) {
			// Saved as the settings without it, which have the default.
			st.Remove = true
			saves = append(saves, st)
		}
	}

	return saves
}

// saveOptions saves as settings the options this copy was started with,
// and those of the exe.xml entries that Start with MSFS replaces with
// -auto alone, given as their command lines. An entry's option the
// settings have with another value, or another entry has, is left out:
// the settings went first in the tray's copy. One that doesn't work is
// dropped, logged: MSFS's start of that entry fails, and so the entry
// can still be replaced, and then removed. It returns the options saved,
// left out and dropped, e.g. "udp=192.168.1.23". Without a folder for
// the settings it fails where there are options to save, so that none is
// lost from MSFS's list of programs; without any it saves none, nor
// reads the settings, so that settings that can't be read now don't stop
// Start with MSFS for nothing.
func (s *liveSettings) saveOptions(entries []string) (savedOptions, error) {
	var none savedOptions

	if !s.startedOptions() && !slices.ContainsFunc(entries, hasOptions) {
		return none, nil
	}

	values, _, err := readSettings(s.dir)
	if err != nil {
		return none, fmt.Errorf("couldn't read the settings: %w", err)
	}

	saves := s.unsaved(values)

	var out savedOptions

	for _, line := range entries {
		var skipped, dropped []string

		saves, skipped, dropped = s.entrySaves(line, values, saves)
		out.Skipped = append(out.Skipped, skipped...)
		out.Dropped = append(out.Dropped, dropped...)
	}

	if len(saves) > 0 {
		err = s.save(saves...)
		if err != nil {
			return none, err
		}
	}

	for _, st := range saves {
		text := st.String()
		if st.Remove {
			// At its default: the setting with another value went.
			text += " (setting removed)"
		}

		out.Saved = append(out.Saved, text)
	}

	return out, nil
}

// optionsMoved notes that Start with MSFS, after saveOptions, replaced
// MSFS's entry with -auto alone, moved, so that the options it gave are
// the settings' from MSFS's next start on; or removed it, not moved.
func (s *liveSettings) optionsMoved(moved bool) { s.moved.Store(moved) }

// hasOptions reports whether an exe.xml entry's command line has options
// the settings would hold, also ones that don't work, see
// entryOptions.
func hasOptions(line string) bool {
	opts, dropped, _ := entryOptions(line)

	return len(opts) > 0 || len(dropped) > 0
}

// entrySaves is saves with the options of the exe.xml entry's command
// line added, and those left out: the ones values, the settings, or
// saves have with another value. The same value counts as saved. It
// also returns those that don't work, which it logs.
func (s *liveSettings) entrySaves(
	line string,
	values map[string]string,
	saves []settingsfile.Setting,
) ([]settingsfile.Setting, []string, []string) {
	opts, dropped, err := entryOptions(line)
	if err != nil {
		s.l.Printf("settings: the old entry %q: dropped what doesn't work: %s (%s)", line,
			strings.Join(dropped, " "), prose.OneLineErr(err))
	}

	var skipped []string

	for _, st := range opts {
		have, ok := values[st.Name]
		keptBy := "the settings have"
		// Given at its default, it went before the settings, see
		// config.defaults: theirs, without it, is that default.
		if i := slices.IndexFunc(s.started.defaults, func(o string) bool {
			return settingsfile.OfOption(o).Name == st.Name
		}); i >= 0 {
			have, ok = settingsfile.OfOption(s.started.defaults[i]).Value, true
			keptBy = "this copy was started with"
		}

		if i := slices.IndexFunc(saves, func(o settingsfile.Setting) bool {
			return o.Name == st.Name
		}); i >= 0 {
			have, ok = saves[i].Value, true
			keptBy = "the settings get"
		}

		switch {
		case !ok:
			saves = append(saves, st)
		case !sameValue(st.Name, have, st.Value):
			s.l.Printf("settings: %s of the old entry left out: %s %s=%s",
				st, keptBy, st.Name, have)

			skipped = append(skipped, st.String())
		}
	}

	return saves, skipped, dropped
}
