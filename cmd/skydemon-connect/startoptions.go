package main

import (
	"fmt"

	"github.com/saschagrunert/skydemon-connect/internal/settingsfile"
)

// Start with MSFS writes -auto alone to exe.xml: the options this copy
// was started with go into the settings first, see saveOptions, so that
// MSFS's start runs as this one does, as with Start with Windows.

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
// and returns those saved, e.g. "udp=192.168.1.23". Without a folder for
// the settings it fails where there are options to save; without any it
// saves none, nor reads the settings, so that settings that can't be read
// now don't stop Start with MSFS for nothing.
func (s *liveSettings) saveOptions() ([]string, error) {
	if !s.startedOptions() {
		return nil, nil
	}

	values, _, err := readSettings(s.dir)
	if err != nil {
		return nil, fmt.Errorf("couldn't read the settings: %w", err)
	}

	saves := s.unsaved(values)
	if len(saves) > 0 {
		err = s.save(saves...)
		if err != nil {
			return nil, err
		}
	}

	var saved []string

	for _, st := range saves {
		text := st.String()
		if st.Remove {
			// At its default: the setting with another value went.
			text += " (setting removed)"
		}

		saved = append(saved, text)
	}

	return saved, nil
}

// optionsMoved notes that Start with MSFS, after saveOptions, replaced
// MSFS's entry with -auto alone, moved, so that the options it gave are
// the settings' from MSFS's next start on; or removed it, not moved.
func (s *liveSettings) optionsMoved(moved bool) { s.moved.Store(moved) }
