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

	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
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

const (
	// settingsFile is the settings file in appDir.
	settingsFile = "settings.txt"
	// trueValue turns an option on.
	trueValue = "true"
	// settingsHeader starts a settings file the app makes.
	settingsHeader = "# SkyDemonConnect's settings. Settings in the tray menu changes them;\r\n" +
		"# you may edit them here too, which applies at the next start. One\r\n" +
		"# option a line, as on the command line but without the dash, e.g.\r\n" +
		"# udp=127.0.0.1,192.168.1.23 or no-traffic=true. See\r\n" +
		"# docs\\reference.md (section Settings), in the zip and on GitHub.\r\n"
)

// setting is an option of the settings file, without its dash; remove
// takes it out of the file.
type setting struct {
	name, value string
	remove      bool
}

// String is the setting as the file and the log have it, e.g. "udp=auto".
func (s setting) String() string { return s.name + "=" + s.value }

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
			b, ok := f.Value.(interface{ IsBoolFlag() bool })
			out[f.Name] = ok && b.IsBoolFlag()
		}
	})

	return out
}

// parseSettings reads a settings file's text: a setting a line,
// name=value, an option on or off also alone, e.g. "no-traffic"; blank
// lines and those starting with # are left out. It returns the values by
// name, the last of each, and what is wrong with the other lines, for the
// log, which names no unknown line's text: it may be, e.g., a key pasted
// into the wrong file.
func parseSettings(text string) (map[string]string, []string) {
	names := settable()
	values := map[string]string{}

	var notes []string

	for i, line := range strings.Split(text, "\n") {
		name, value, hasValue, ok := settingLine(line)
		if !ok {
			continue
		}

		isBool, known := names[name]

		switch {
		case !known:
			notes = append(notes, fmt.Sprintf("line %d: no setting, left out", i+1))
		case !hasValue && !isBool:
			notes = append(notes, fmt.Sprintf("line %d: %s without a value, left out", i+1, name))
		case !hasValue:
			values[name] = trueValue
		default:
			values[name] = value
		}
	}

	return values, notes
}

// settingLine is a line's setting: its name, without dashes, and value,
// without spaces around or quotes, whether it has one, and whether the
// line has a setting at all.
func settingLine(line string) (string, string, bool, bool) {
	line = strings.TrimSpace(line)
	if line == "" || strings.HasPrefix(line, "#") {
		return "", "", false, false
	}

	name, value, hasValue := strings.Cut(line, "=")
	value = strings.TrimSpace(value)

	if len(value) >= 2 && value[0] == '"' && value[len(value)-1] == '"' {
		value = value[1 : len(value)-1]
	}

	return strings.TrimLeft(strings.TrimSpace(name), "-"), value, hasValue, true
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
		s := setting{name: name, value: values[name]}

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
			out.args, out.passOn, out.given = c.args, c.passOn, c.given
			out.prepared, out.waited, out.msfs = c.prepared, c.waited, c.msfs
			out.settingsDir = c.settingsDir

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

	text, err := readAppFile(filepath.Join(dir, settingsFile))

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return nil, nil, nil
	case err != nil:
		return nil, nil, err
	}

	values, notes := parseSettings(text)
	for i, n := range notes {
		notes[i] = settingsFile + " " + n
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

// setLine is a settings file's text with the setting name set to value,
// in place of its line, or added at the end, or without its lines with
// remove, keeping the other lines. A file without any is started with
// settingsHeader. Lines end in CR LF, for Notepad.
func setLine(text, name, value string, remove bool) string {
	line := setting{name: name, value: value}.String()
	if remove {
		line = ""
	}

	out := replaceLine(strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n"), name, line)

	if len(out) == 0 {
		return settingsHeader
	}

	joined := strings.Join(out, "\r\n") + "\r\n"
	if strings.TrimSpace(text) == "" {
		joined = settingsHeader + joined
	}

	return joined
}

// replaceLine is lines with the first of the setting name replaced by
// line, or line added at the end, and the others of name left out, as
// are blank lines at the end; "" for line leaves out all of name.
func replaceLine(lines []string, name, line string) []string {
	var out []string

	for _, l := range lines {
		got, _, _, ok := settingLine(l)

		switch {
		case !ok || got != name:
			out = append(out, l)
		case line != "":
			out = append(out, line)
			line = ""
		}
	}

	for len(out) > 0 && strings.TrimSpace(out[len(out)-1]) == "" {
		out = out[:len(out)-1]
	}

	if line != "" {
		out = append(out, line)
	}

	return out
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
// passed them on.
func entryOptions(line string) ([]setting, error) {
	set, local := newFlags()

	err := set.Parse(exexml.SplitArgs(line))
	if err != nil {
		return nil, friendly(err, set)
	}

	var out []setting

	set.Visit(func(f *flag.Flag) {
		if !local[f.Name] && f.Value.String() != f.DefValue {
			out = append(out, setting{name: f.Name, value: f.Value.String()})
		}
	})

	return out, nil
}

// optionOf is the setting of a passed-on option, e.g. "-udp=auto".
func optionOf(option string) setting {
	name, value, _ := strings.Cut(strings.TrimPrefix(option, "-"), "=")

	return setting{name: name, value: value}
}

// writeAppFile writes text to the file name in dir, which it makes if
// needed, whole or not at all.
func writeAppFile(dir, name, text string) error {
	err := os.MkdirAll(dir, dirMode)
	if err != nil {
		return err
	}

	return fileio.Write(filepath.Join(dir, name), []byte(text))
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
// Settings submenu changes. A change there to where positions go or to
// the traffic applies at once; the rest, and a change of the file by
// hand, apply from the next start.
type liveSettings struct {
	l *log.Logger
	// started is the config the app started with.
	started *config
	// useUDP sends to spec from now on, nil when UDP is off. useTraffic
	// turns the traffic on or off, nil when it can't.
	useUDP     func(spec *targets.Spec)
	useTraffic func(on bool)
	// open opens a file, e.g. the settings file in Notepad.
	open   func(string) error
	getenv func(string) string
	// dir holds the settings file, the openAIP key and the SimBrief
	// user; "" for none, when nothing can be saved.
	dir string

	// mu keeps one change of the file at a time.
	mu sync.Mutex
}

// newLiveSettings are the settings in dir of the app started with c.
func newLiveSettings(c *config, dir string, l *log.Logger) *liveSettings {
	return &liveSettings{l: l, started: c, dir: dir, getenv: os.Getenv}
}

// current is the settings file's values now, and the config they make
// with the options this copy was started with, which go first, for the
// menu: nothing of it is applied.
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
func (s *liveSettings) save(settings ...setting) error {
	if s.dir == "" {
		return errNoAppDir
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	path := filepath.Join(s.dir, settingsFile)

	text, err := readAppFile(path)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		text = ""
	case err != nil:
		return fmt.Errorf("couldn't save the settings: %w", err)
	}

	for _, st := range settings {
		text = setLine(text, st.name, st.value, st.remove)
	}

	err = writeAppFile(s.dir, settingsFile, text)
	if err != nil {
		return fmt.Errorf("couldn't save the settings: %w", err)
	}

	for _, st := range settings {
		if st.remove {
			s.l.Printf("settings: removed %s", st.name)
		} else {
			s.l.Printf("settings: saved %s", st)
		}
	}

	return nil
}

// optionsSaved reports whether the settings hold the options this copy
// was started with, as Start with MSFS saves them; without a folder for
// them, they count as saved, as nothing can be.
func (s *liveSettings) optionsSaved() bool {
	if s.dir == "" {
		return true
	}

	values, _, err := readSettings(s.dir)
	if err != nil {
		return false
	}

	for _, o := range s.started.passOn {
		st := optionOf(o)

		v, ok := values[st.name]
		if !ok || !sameValue(st.name, v, st.value) {
			return false
		}
	}

	return true
}

// errEntry is an exe.xml entry whose options can't be read: Start with
// MSFS then leaves exe.xml as it is, rather than drop them.
var errEntry = errors.New("MSFS's entry for SkyDemonConnect has options that can't be read")

// saveOptions saves as settings the options this copy was started with,
// and those of the exe.xml entries that Start with MSFS replaces with
// -auto alone, given as their command lines. An entry's option the
// settings have with another value, or another entry has, is left out:
// the settings went first in the tray's copy. It returns the options
// saved and those left out, e.g. "udp=192.168.1.23"; an entry it can't
// read is an error.
func (s *liveSettings) saveOptions(entries []string) ([]string, []string, error) {
	values, _, err := readSettings(s.dir)
	if err != nil {
		return nil, nil, fmt.Errorf("couldn't read the settings: %w", err)
	}

	var saves []setting

	for _, o := range s.started.passOn {
		st := optionOf(o)
		if v, ok := values[st.name]; !ok || !sameValue(st.name, v, st.value) {
			saves = append(saves, st)
		}
	}

	var skipped []string

	for _, line := range entries {
		var left []string

		saves, left, err = s.entrySaves(line, values, saves)
		if err != nil {
			return nil, nil, err
		}

		skipped = append(skipped, left...)
	}

	if len(saves) == 0 {
		return nil, skipped, nil
	}

	err = s.save(saves...)
	if err != nil {
		return nil, nil, err
	}

	out := make([]string, len(saves))
	for i, st := range saves {
		out[i] = st.String()
	}

	return out, skipped, nil
}

// entrySaves is saves with the options of the exe.xml entry's command
// line added, and those left out: the ones values, the settings, or
// saves have with another value. The same value counts as saved.
func (s *liveSettings) entrySaves(
	line string,
	values map[string]string,
	saves []setting,
) ([]setting, []string, error) {
	opts, err := entryOptions(line)
	if err != nil {
		s.l.Printf("settings: the old entry's options, %q: %v", line, err)

		return nil, nil, fmt.Errorf("%w (%s); remove it, or fix it by hand: %w",
			errEntry, line, err)
	}

	var skipped []string

	for _, st := range opts {
		have, ok := values[st.name]
		if i := slices.IndexFunc(saves, func(o setting) bool { return o.name == st.name }); i >= 0 {
			have, ok = saves[i].value, true
		}

		switch {
		case !ok:
			saves = append(saves, st)
		case !sameValue(st.name, have, st.value):
			s.l.Printf("settings: %s of the old entry left out: the settings have %s=%s",
				st, st.name, have)

			skipped = append(skipped, st.String())
		}
	}

	return saves, skipped, nil
}
