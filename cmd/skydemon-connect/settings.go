package main

import (
	"cmp"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/settingsfile"
	"github.com/saschagrunert/skydemon-connect/internal/targets"
)

// The settings file holds options as the command line takes them, one a
// line, e.g. "udp=127.0.0.1,192.168.1.23", for every start, the tray's and
// MSFS's: Start with MSFS writes -auto alone to exe.xml. It is plain text
// rather than JSON, as for the openAIP key and the SimBrief user: Notepad
// opens it, and a Windows path needs no escaping. An option given on the
// command line goes first. A line that is wrong is logged and left out,
// never fatal. The file is read as the app starts: a change by hand
// applies from the next start.

// newFlags is a flag set with the options defined, into a config thrown
// away, and the names of the local ones, which the settings can't hold.
func newFlags() (*flag.FlagSet, map[string]bool) {
	var (
		c    config
		opts given
	)

	set := flag.NewFlagSet("SkyDemonConnect", flag.ContinueOnError)
	set.SetOutput(io.Discard)

	return set, define(set, &c, &opts)
}

// settable are the options the settings file can hold, with whether each
// is on or off: those Start with MSFS passed on in exe.xml.
func settable() map[string]bool {
	set, local := newFlags()
	out := map[string]bool{}

	set.VisitAll(func(f *flag.Flag) {
		if !local[f.Name] {
			out[f.Name] = isBoolFlag(f)
		}
	})

	return out
}

// parseSettings reads a settings file's text, of the options settable,
// see settingsfile.Parse.
func parseSettings(text string) (map[string]string, []string) {
	return settingsfile.Parse(text, settable())
}

// settingOrder are the names of values in the order withSettings tries
// them: -com and -baud first, as -baud and an empty -udp need -com, then
// by name.
func settingOrder(values map[string]string) []string {
	first := []string{"com", "baud"}
	rank := func(name string) int {
		i := slices.Index(first, name)
		if i < 0 {
			return len(first)
		}

		return i
	}

	names := slices.Sorted(maps.Keys(values))
	slices.SortStableFunc(names, func(a, b string) int { return cmp.Compare(rank(a), rank(b)) })

	return names
}

// withSettings is c, as the command line gave it, with values, the
// settings, for the options not given: each is taken unless it is wrong,
// alone or with those before, e.g. -baud without -com. c.notes says which
// it took and why it left any out, for the log.
func withSettings(c *config, values map[string]string) config {
	var (
		taken []string
		notes []string
	)

	for _, name := range settingOrder(values) {
		s := settingsfile.Setting{Name: name, Value: values[name]}

		if c.given[name] {
			notes = append(notes, fmt.Sprintf("%s left out: -%s given", s, name))

			continue
		}

		try := append(append(slices.Clone(taken), "-"+s.String()), c.args...)

		_, _, err := parseFlags(try)
		if err != nil {
			notes = append(notes, fmt.Sprintf("%s left out: %v", s, errors.Unwrap(err)))

			continue
		}

		taken = append(taken, "-"+s.String())
	}

	out := *c

	if len(taken) > 0 {
		next, _, err := parseFlags(append(slices.Clone(taken), c.args...))
		if err == nil {
			out = next
			out.runState = c.runState

			used := make([]string, len(taken))
			for i, t := range taken {
				used[i] = strings.TrimPrefix(t, "-")
			}

			notes = append([]string{"using " + strings.Join(used, " ")}, notes...)
		}
	}

	out.notes = append(slices.Clone(c.notes), notes...)

	return out
}

// readSettings reads the settings file in dir, none if it isn't there,
// and returns its values and what is wrong with its lines, for the log, or
// why it couldn't be read.
func readSettings(dir string) (map[string]string, []string, error) {
	if dir == "" {
		return nil, nil, nil
	}

	text, err := readAppFileAtMost(filepath.Join(dir, settingsfile.Name), maxSettingsFile)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return nil, nil, nil
	case err != nil:
		return nil, nil, err
	}

	values, notes := parseSettings(text)
	for i, n := range notes {
		notes[i] = settingsfile.Name + " " + n
	}

	return values, notes, nil
}

// configure is c with the settings of dir, see withSettings.
func configure(c *config, dir string) config {
	values, notes, err := readSettings(dir)
	if err != nil {
		notes = append(notes, fmt.Sprintf("%v; no settings used", err))
	}

	c.notes = append(c.notes, notes...)
	c.settingsDir = dir

	return withSettings(c, values)
}

// sameValue reports whether a and b are the same value of the option
// name, e.g. "true" and "1" of -no-traffic.
func sameValue(name, a, b string) bool {
	return canonical(name, a) == canonical(name, b)
}

// canonical is value of the option name as flag prints it, or value as
// it is if the option takes no such value.
func canonical(name, value string) string {
	set, _ := newFlags()

	f := set.Lookup(name)
	if f == nil || f.Value.Set(value) != nil {
		return value
	}

	return f.Value.String()
}

// entryOptions are the options of an exe.xml entry's command line that
// the settings can hold, unless at their default, as Start with MSFS
// passed them on; and those that can't be read, as the line has them,
// e.g. "-nope" or "-udp" without its value, with why, joined. The others
// are read all the same: MSFS's start of the entry fails on any of them.
func entryOptions(line string) ([]settingsfile.Setting, []string, error) {
	set, local := newFlags()

	var (
		dropped []string
		errs    []error
	)

	for _, option := range optionArgs(exexml.SplitArgs(line), set) {
		err := set.Parse(option)
		if err == nil && set.NArg() > 0 {
			err = fmt.Errorf("%q %w", set.Arg(0), errNotOption)
		} else if err != nil {
			err = friendly(err, set)
		}

		if err != nil {
			dropped = append(dropped, strings.Join(option, " "))
			errs = append(errs, err)
		}
	}

	var out []settingsfile.Setting

	set.Visit(func(f *flag.Flag) {
		if !local[f.Name] && f.Value.String() != f.DefValue {
			out = append(out, settingsfile.Setting{Name: f.Name, Value: f.Value.String()})
		}
	})

	return out, dropped, errors.Join(errs...)
}

var errNotOption = errors.New("isn't an option")

// optionArgs are args split into their options, as set would read them:
// each with its value, if it takes the next arg; an arg that is none
// alone.
func optionArgs(args []string, set *flag.FlagSet) [][]string {
	var out [][]string

	for i := 0; i < len(args); i++ {
		option := []string{args[i]}

		name, dashed := strings.CutPrefix(args[i], "-")
		name = strings.TrimPrefix(name, "-")
		_, _, inline := strings.Cut(name, "=")

		if f := set.Lookup(name); dashed && !inline && f != nil && !isBoolFlag(f) &&
			i+1 < len(args) {
			i++
			option = append(option, args[i])
		}

		out = append(out, option)
	}

	return out
}

// isBoolFlag reports whether f is an option on or off, which takes no
// next arg.
func isBoolFlag(f *flag.Flag) bool {
	b, ok := f.Value.(interface{ IsBoolFlag() bool })

	return ok && b.IsBoolFlag()
}

// writeAppFile writes text to the file name in dir, which it makes if
// needed, whole or not at all.
func writeAppFile(dir, name, text string) error {
	return fileio.WriteMkdir(filepath.Join(dir, name), []byte(text))
}

// removeAppFile removes the file name in dir, if it is there.
func removeAppFile(dir, name string) error {
	err := os.Remove(filepath.Join(dir, name))
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}

	return err
}

// liveSettings are the settings while the app runs, which the tray's
// settings window changes. A change there to where positions go, to the
// traffic, to GDL90, to the import of new SimBrief plans or to the
// openAIP key applies at once, as the SimBrief user, read at each use,
// does; the rest, and a change of the
// file by hand, apply from the next start.
type liveSettings struct {
	l *log.Logger
	// started is the config the app started with.
	started *config
	// useUDP sends to spec from now on, nil when UDP is off. useTraffic
	// turns the traffic on or off, nil when it can't, and useGDL90 GDL90,
	// nil when UDP is off.
	useUDP     func(spec *targets.Spec)
	useTraffic func(on bool)
	useGDL90   func(on bool)
	// keyChanged has the routes read the openAIP key anew, nil without
	// routes, see liveOpenAIP.
	keyChanged func()
	// useAutoImport turns the import of new SimBrief plans on or off, see
	// simbriefWatch.setOn, nil when it can't, and simbriefChanged tells it
	// the SimBrief user changed, nil for none.
	useAutoImport   func(on bool)
	simbriefChanged func()
	// open opens a file, e.g. the settings file in Notepad.
	open   func(string) error
	getenv func(string) string
	// isFolder checks a routes folder typed, for at most folderWait, see
	// checkFolder.
	isFolder   func(string) error
	folderWait time.Duration
	// dir holds the settings file, the openAIP key and the SimBrief
	// user; "" for none, when nothing can be saved.
	dir string

	// moved: Start with MSFS saved the options as settings, see
	// saveOptions, and replaced MSFS's entry, see optionsMoved, and
	// hasn't removed it since.
	moved atomic.Bool

	// mu keeps one change of the file at a time, and guards readErr.
	mu sync.Mutex
	// readErr is the error reading the file last logged, see items: "" for
	// none.
	readErr string
}

// newLiveSettings are the settings in dir of the app started with c.
func newLiveSettings(c *config, dir string, l *log.Logger) *liveSettings {
	return &liveSettings{
		l: l, started: c, dir: dir, getenv: os.Getenv, isFolder: isFolder, folderWait: folderWait,
	}
}

// current is the settings file's values now, and the config they make
// with the options this copy was started with, which go first, for the
// settings window: nothing of it is applied.
func (s *liveSettings) current() (config, map[string]string, error) {
	values, _, err := readSettings(s.dir)
	if err != nil {
		return *s.started, nil, err
	}

	base, _, err := parseFlags(s.started.args)
	if err != nil {
		return *s.started, values, err
	}

	return withSettings(&base, values), values, nil
}

// onOff is "on" or "off".
func onOff(on bool) string {
	if on {
		return "on"
	}

	return "off"
}

var errNoAppDir = errors.New(`no folder for the settings: %LOCALAPPDATA% isn't set`)

// save sets the settings in the file, in order.
func (s *liveSettings) save(settings ...settingsfile.Setting) error {
	if s.dir == "" {
		return errNoAppDir
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	path := filepath.Join(s.dir, settingsfile.Name)

	text, err := readAppFileAtMost(path, maxSettingsFile)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		text = ""
	case err != nil:
		return fmt.Errorf("couldn't save the settings: %w", err)
	}

	for _, st := range settings {
		text = settingsfile.Set(text, st)
	}

	err = writeAppFile(s.dir, settingsfile.Name, text)
	if err != nil {
		return fmt.Errorf("couldn't save the settings: %w", err)
	}

	for _, st := range settings {
		if st.Remove {
			s.l.Printf("settings: removed %s", st.Name)
		} else {
			s.l.Printf("settings: saved %s", st)
		}
	}

	return nil
}

// optionsSaved reports whether the settings hold the options this copy
// was started with, as Start with MSFS saves them; without a folder for
// them, or without any, they count as saved, the settings not read.
func (s *liveSettings) optionsSaved() bool {
	if s.dir == "" || len(s.started.passOn) == 0 {
		return true
	}

	values, _, err := readSettings(s.dir)

	return err == nil && s.savedIn(values)
}

// savedIn is optionsSaved of values, the settings read, nil for none or
// for a file that can't be read.
func (s *liveSettings) savedIn(values map[string]string) bool {
	if s.dir == "" {
		return true
	}

	for _, o := range s.started.passOn {
		st := settingsfile.OfOption(o)

		v, ok := values[st.Name]
		if !ok || !sameValue(st.Name, v, st.Value) {
			return false
		}
	}

	return true
}

// saveOptions saves as settings the options this copy was started with,
// and those of the exe.xml entries that Start with MSFS replaces with
// -auto alone, given as their command lines. An entry's option the
// settings have with another value, or another entry has, is left out:
// the settings went first in the tray's copy. One that can't be read is
// dropped, logged: MSFS's start of that entry fails, and so the entry
// can still be replaced, and then removed. It returns the options saved,
// left out and dropped, e.g. "udp=192.168.1.23". Without a folder for
// the settings it fails where there are options to save, so that none is
// lost from MSFS's list of programs; without any it saves none, nor
// reads the settings, so that settings that can't be read now don't stop
// Start with MSFS for nothing.
func (s *liveSettings) saveOptions(entries []string) (savedOptions, error) {
	var none savedOptions

	if len(s.started.passOn) == 0 && !slices.ContainsFunc(entries, hasOptions) {
		return none, nil
	}

	values, _, err := readSettings(s.dir)
	if err != nil {
		return none, fmt.Errorf("couldn't read the settings: %w", err)
	}

	saves := s.startedSaves(values)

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
		out.Saved = append(out.Saved, st.String())
	}

	return out, nil
}

// startedSaves are the options this copy was started with that values,
// the settings, don't have with the same value.
func (s *liveSettings) startedSaves(values map[string]string) []settingsfile.Setting {
	var saves []settingsfile.Setting

	for _, o := range s.started.passOn {
		st := settingsfile.OfOption(o)
		if v, ok := values[st.Name]; !ok || !sameValue(st.Name, v, st.Value) {
			saves = append(saves, st)
		}
	}

	return saves
}

// optionsMoved notes that Start with MSFS, after saveOptions, replaced
// MSFS's entry with -auto alone, moved, so that the options it gave are
// the settings' from MSFS's next start on; or removed it, not moved.
func (s *liveSettings) optionsMoved(moved bool) { s.moved.Store(moved) }

// hasOptions reports whether an exe.xml entry's command line has options
// the settings would hold, also ones that can't be read, see
// entryOptions.
func hasOptions(line string) bool {
	opts, dropped, _ := entryOptions(line)

	return len(opts) > 0 || len(dropped) > 0
}

// entrySaves is saves with the options of the exe.xml entry's command
// line added, and those left out: the ones values, the settings, or
// saves have with another value. The same value counts as saved. It
// also returns those that can't be read, which it logs.
func (s *liveSettings) entrySaves(
	line string,
	values map[string]string,
	saves []settingsfile.Setting,
) ([]settingsfile.Setting, []string, []string) {
	opts, dropped, err := entryOptions(line)
	if err != nil {
		s.l.Printf("settings: the old entry %q: dropped what can't be read: %s (%v)", line,
			strings.Join(dropped, " "), err)
	}

	var skipped []string

	for _, st := range opts {
		have, ok := values[st.Name]
		if i := slices.IndexFunc(saves, func(o settingsfile.Setting) bool {
			return o.Name == st.Name
		}); i >= 0 {
			have, ok = saves[i].Value, true
		}

		switch {
		case !ok:
			saves = append(saves, st)
		case !sameValue(st.Name, have, st.Value):
			s.l.Printf("settings: %s of the old entry left out: the settings have %s=%s",
				st, st.Name, have)

			skipped = append(skipped, st.String())
		}
	}

	return saves, skipped, dropped
}
