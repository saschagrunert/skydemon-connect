package main

import (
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
	"unicode"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/settingsfile"
	"github.com/saschagrunert/skydemon-connect/internal/targets"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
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

	set := flag.NewFlagSet(appName, flag.ContinueOnError)
	set.SetOutput(io.Discard)

	return set, define(set, &c, &opts)
}

// settable are the options the settings file can hold, with whether each
// is on or off: those Start with MSFS passed on in exe.xml. With them are
// removedOptions, which a file of an earlier version may have, and which
// withSettings leaves out, their values unread.
func settable() map[string]bool {
	set, local := newFlags()
	out := map[string]bool{}

	set.VisitAll(func(f *flag.Flag) {
		if !local[f.Name] {
			out[f.Name] = isBoolFlag(f)
		}
	})

	for _, name := range removedOptions() {
		out[name] = true
	}

	return out
}

// parseSettings reads a settings file's text, of the options settable,
// see settingsfile.Parse.
func parseSettings(text string) (map[string]string, []string) {
	return settingsfile.Parse(text, settable())
}

// withSettings is c, as the command line gave it, with values, the
// settings, for the options not given: each is taken unless it is wrong,
// alone or with those given, e.g. -no-traffic with -test-traffic. c.notes
// says which it took and why it left any out, for the log, and c.unused
// which are wrong by themselves, for the pilot.
func withSettings(c *config, values map[string]string) config {
	var (
		taken  []string
		notes  []string
		unused = slices.Clone(c.unused)
	)

	for _, name := range slices.Sorted(maps.Keys(values)) {
		s := settingsfile.Setting{Name: name, Value: values[name]}

		if slices.Contains(removedOptions(), name) {
			notes = append(notes, name+leftOutText)

			continue
		}

		if c.given[name] {
			notes = append(notes, fmt.Sprintf("%s left out: -%s given", s, name))

			continue
		}

		try := append(append(slices.Clone(taken), "-"+s.String()), c.args...)

		_, _, err := parseFlags(try)
		if err != nil {
			notes = append(notes, fmt.Sprintf("%s left out: %v", s, errors.Unwrap(err)))

			// Also wrong by itself.
			_, _, err = parseFlags([]string{"-" + s.String()})
			if err != nil {
				unused = append(unused, name)
			}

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
	out.unused = unused

	return out
}

// unusedLines are the lines of the settings file that notes, readSettings',
// tell of, e.g. "line 2", for config.unused.
func unusedLines(notes []string) []string {
	lines := make([]string, len(notes))
	for i, n := range notes {
		lines[i], _, _ = strings.Cut(strings.TrimPrefix(n, settingsfile.Name+" "), ":")
	}

	return lines
}

// unusedShown is how many of config.unused unusedText names.
const unusedShown = 3

// unusedText says what of the settings file isn't used, "" for nothing:
// the options' names and the lines' numbers, never what they say, which
// may be, e.g., a key pasted into the wrong file.
func unusedText(unused []string) string {
	if len(unused) == 0 {
		return ""
	}

	text := strings.Join(unused[:min(len(unused), unusedShown)], ", ")
	if more := len(unused) - unusedShown; more > 0 {
		text += fmt.Sprintf(" and %d more", more)
	}

	return "Not used in " + settingsfile.Name + ": " + text + "."
}

// readSettings reads the settings file in dir, none if it isn't there,
// and returns its values and what is wrong with its lines, for the log, or
// why it couldn't be read: one another program has open is tried again for
// about a second, as a start would go without any setting until the next.
func readSettings(dir string) (map[string]string, []string, error) {
	if dir == "" {
		return nil, nil, nil
	}

	text, err := userfolders.ReadAppFileAtMost(
		filepath.Join(dir, settingsfile.Name),
		maxSettingsFile,
	)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return nil, nil, nil
	case err != nil:
		return nil, nil, err
	}

	values, notes, err := checkedSettings(text)
	for i, n := range notes {
		notes[i] = settingsfile.Name + " " + n
	}

	return values, notes, err
}

// configure is c with the settings of dir, see withSettings.
func configure(c *config, dir string) config {
	values, notes, err := readSettings(dir)
	if err != nil {
		c.unreadable = true

		notes = append(notes, fmt.Sprintf("%v; no settings used", err))
	} else {
		c.unused = unusedLines(notes)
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

// isBoolFlag reports whether f is an option on or off, which takes no
// next arg.
func isBoolFlag(f *flag.Flag) bool {
	b, ok := f.Value.(interface{ IsBoolFlag() bool })

	return ok && b.IsBoolFlag()
}

// liveSettings are the settings while the app runs, which the tray's
// settings window changes. A change there to where positions go, to the
// traffic, to GDL90, to the EFB page's window, to the import of new
// SimBrief plans or to the openAIP key applies at once, as the SimBrief
// user, read at each use, does; the rest, and a change of the file by hand,
// apply from the next start.
type liveSettings struct {
	l *log.Logger
	// started is the config the app started with.
	started *config
	// useUDP sends to spec from now on. useTraffic turns the traffic on or
	// off, nil when it can't, and useGDL90 GDL90.
	useUDP     func(spec *targets.Spec)
	useTraffic func(on bool)
	useGDL90   func(on bool)
	// useWindow has the EFB page's window open as MSFS starts, nil without
	// one, see newPageWindow.
	useWindow func(on bool)
	// useNewPlans turns the import of new SimBrief plans on or off.
	useNewPlans func(on bool)
	// keyChanged has the routes read the openAIP key anew, and reports
	// whether a namer does so now, nil without routes, see liveOpenAIP.
	keyChanged func() bool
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

	// mu keeps one change of the file at a time, and guards readErrs.
	mu sync.Mutex
	// readErrs are the errors reading the settings file and the files of
	// dir the window shows last logged, by name, see logFileErr: none for
	// none.
	readErrs map[string]string
}

// newLiveSettings are the settings in dir of the app started with c.
func newLiveSettings(c *config, dir string, l *log.Logger) *liveSettings {
	return &liveSettings{
		l:          l,
		started:    c,
		dir:        dir,
		getenv:     os.Getenv,
		isFolder:   fileio.IsFolder,
		folderWait: folderWait,
	}
}

// current is the settings file's values now, and the config they make
// with the options this copy was started with, which go first, for the
// settings window: nothing of it is applied.
func (s *liveSettings) current() (config, map[string]string, error) {
	values, notes, err := readSettings(s.dir)
	if err != nil {
		return *s.started, nil, err
	}

	base, _, err := parseFlags(s.started.args)
	if err != nil {
		return *s.started, values, err
	}

	base.unused = unusedLines(notes)

	return withSettings(&base, values), values, nil
}

var (
	errNoAppDir      = userfolders.ErrNoAppDir
	errNoSettingRead = errors.New(settingsfile.Name + " has lines but no setting that reads, " +
		"e.g. as saved in another encoding: correct it in Notepad, or delete it")
)

// checkedSettings rejects a garbled file if none of its settings can
// be read. Its options might otherwise be lost on save or appear to
// have been cleared. Comments and obsolete options alone are fine.
func checkedSettings(text string) (map[string]string, []string, error) {
	values, notes := parseSettings(text)
	if len(values) == 0 && len(notes) > 0 && strings.ContainsFunc(text, garbled) {
		return nil, notes, errNoSettingRead
	}

	return values, notes, nil
}

// garbled reports whether r is in no settings file read as it was saved:
// U+FFFD of a byte that isn't UTF-8, or a control character but the line
// breaks and tabs.
func garbled(r rune) bool {
	return r == utf8.RuneError || unicode.IsControl(r) && r != '\r' && r != '\n' && r != '\t'
}

// save sets the settings in the file, in order.
func (s *liveSettings) save(settings ...settingsfile.Setting) error {
	if s.dir == "" {
		return errNoAppDir
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	path := filepath.Join(s.dir, settingsfile.Name)

	// Read as readSettings does: the file may be held for a moment right
	// after a write, e.g. by a virus scanner, even by this OK's own write.
	text, err := userfolders.ReadAppFileAtMost(path, maxSettingsFile)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		text = ""
	case err != nil:
		return fmt.Errorf("couldn't save the settings: %w", err)
	}

	_, _, err = checkedSettings(text)
	if err != nil {
		return fmt.Errorf("couldn't save the settings: %w", err)
	}

	for _, st := range settings {
		text = settingsfile.Set(text, st)
	}

	// Set writes CRLF and the file is saved as UTF-8. Even the lines
	// kept as they were may now take more bytes than we can read.
	if len(text) > maxSettingsFile {
		return fmt.Errorf("couldn't save the settings: %w (over %d KB), "+
			"shorten %s first", fileio.ErrTooBig, maxSettingsKB, settingsfile.Name)
	}

	err = userfolders.WriteAppFile(s.dir, settingsfile.Name, text)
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
