package main

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/appupdate"
	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/foreflight"
	"github.com/saschagrunert/skydemon-connect/internal/settingsfile"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/simbriefimport"
	"github.com/saschagrunert/skydemon-connect/internal/targets"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
	"github.com/saschagrunert/skydemon-connect/internal/update"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
	"github.com/saschagrunert/skydemon-connect/internal/win"
)

// The tray's settings window, of Settings….

// Settings texts.
const (
	// noFolderText greys the fields out without appDir.
	noFolderText = "no folder for settings"
	// fromEntryText greys out a field whose option MSFS's entry gave, and
	// movedText one whose option Start with MSFS moved into the settings
	// since: the field is free once MSFS starts the app anew.
	fromEntryText = "set in MSFS's entry: tick Start with MSFS"
	movedText     = "saved: applies at MSFS's next start"
	// thisPC is where SkyDemon on this PC listens, which a tablet's
	// address comes with.
	thisPC = "127.0.0.1"
	// keyShown is how many of the openAIP key's last characters a
	// confirmation shows, of a key at least keyHidden longer.
	keyShown  = 4
	keyHidden = 8
)

// logReadErr logs err, of reading the settings, see logFileErr.
func (s *liveSettings) logReadErr(err error) { s.logFileErr(settingsfile.Name, err) }

// logFileErr logs err, of reading the file name, unless it was the last
// logged of it: once again only after another, or after none. So a file
// that can't be read isn't logged each time the window opens.
func (s *liveSettings) logFileErr(name string, err error) {
	msg := ""
	if err != nil {
		msg = err.Error()
	}

	s.mu.Lock()
	if s.readErrs == nil {
		s.readErrs = map[string]string{}
	}

	changed := msg != s.readErrs[name]
	s.readErrs[name] = msg
	s.mu.Unlock()

	if changed && err != nil {
		s.l.Printf("settings: %v", err)
	}
}

// unreadable reports whether the settings file couldn't be read when the
// window last opened, see logReadErr.
func (s *liveSettings) unreadable() bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.readErrs[settingsfile.Name] != ""
}

// off is why the item of the option name is greyed out, "" for none: the
// option was given at the start, e.g. by MSFS's entry of an older
// version, which a click on Start with MSFS moves into the settings,
// after which it says so, as values, the settings the window read, see
// current, tell, or there is no folder for settings. With the settings
// unreadable, it says only that the option was given: whether it moved
// can't be told, and a tick of Start with MSFS can't save it.
func (s *liveSettings) off(name string, values map[string]string) string {
	switch {
	case s.dir == "":
		return noFolderText
	case name == "" || !s.started.given[name]:
		return ""
	case values == nil && s.unreadable():
		return "-" + name + " given at start"
	case s.started.auto && s.moved.Load() && s.savedIn(values):
		return movedText
	case s.started.auto:
		return fromEntryText
	}

	return "-" + name + " given at start"
}

// applyUDP sends to value, a -udp checked, from now on, and reports
// whether it could.
func (s *liveSettings) applyUDP(value string) bool {
	spec, err := targets.Parse(value, foreflight.Port)
	if err != nil {
		s.l.Printf("settings: udp=%s: %v", value, err)

		return false
	}

	s.useUDP(spec)

	return true
}

// maskKey shows a key's end only, e.g. "ending in 4f2a", and none of a
// short one.
func maskKey(key string) string {
	if len(key) < keyShown+keyHidden {
		return "hidden"
	}

	return "ending in " + key[len(key)-keyShown:]
}

// fileLine is the first line of the file name in dir, see
// userfolders.FirstLine, "" for none, also of no file. It is tried again
// for about a second while another program has it open, as settings.txt
// is, see userfolders.ReadAppFile: else the field would say it can't be
// read for a moment's hold.
func (s *liveSettings) fileLine(name string) (string, error) {
	text, err := userfolders.ReadAppFile(filepath.Join(s.dir, name))

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return "", nil
	case err != nil:
		return "", err
	}

	return userfolders.FirstLine(text), nil
}

// unreadableFileCue is the cue of the SimBrief user's or the openAIP
// key's field, of its file, which can't be read.
const unreadableFileCue = "can't read %s: see the log"

// fileField is the text of a field of the file name in dir, its first
// line, and its cue: cue, or, of a file that is there but can't be read,
// e.g. one too large, that it can't, as the field is empty then, which
// would read as not set up. Why is logged, once, see logFileErr, never
// the file's text; what is typed in the field replaces the file.
func (s *liveSettings) fileField(name, cue string) (string, string) {
	text, err := s.fileLine(name)
	s.logFileErr(name, err)

	if err != nil {
		return "", fmt.Sprintf(unreadableFileCue, name)
	}

	return text, cue
}

// saveFile writes text alone to the file name in dir, or removes the
// file for "". It logs which, never the text.
func (s *liveSettings) saveFile(name, text string) error {
	var err error

	if text == "" {
		err = userfolders.RemoveAppFile(s.dir, name)
	} else {
		err = userfolders.WriteAppFile(s.dir, name, text+"\r\n")
	}

	if err != nil {
		return fmt.Errorf("couldn't save %s: %w", name, err)
	}

	if text == "" {
		s.l.Printf("settings: removed %s", filepath.Join(s.dir, name))
	} else {
		s.l.Printf("settings: saved %s", filepath.Join(s.dir, name))
	}

	return nil
}

// The settings window's labels, which also find its fields, and its other
// texts.
const (
	labelMSFS     = "Start with MSFS"
	labelWindows  = "Start with Windows"
	labelWindow   = "Open the EFB page when MSFS starts"
	labelTablet   = "Tablet address"
	labelTraffic  = "Send traffic"
	labelGDL90    = "Send GDL90"
	labelRoutes   = "SkyDemon routes"
	labelFolder   = "Routes folder"
	labelSimBrief = "SimBrief user"
	labelNewPlans = "Import new SimBrief plans"
	labelOpenAIP  = "openAIP key"
	labelChannel  = "Channel"
	openFileText  = "Open settings file"
	// noExeText greys out the starts without the exe's own path, as the
	// updates say then too, and msfsNotFoundText Start with MSFS without
	// an MSFS 2024: neither the Microsoft Store's nor Steam's folder is
	// there, which MSFS makes as it first starts. MSFS 2020 doesn't
	// count: its exe.xml isn't written.
	noExeText        = "can't find its own program file"
	msfsNotFoundText = "MSFS 2024 not found: start it once first"
	// The notes at the top of the window.
	tooBigNote     = "The settings file isn't used: it is over %d KB."
	unreadableNote = "The settings file isn't used: it can't be read, see the log."
	msfsOtherNote  = "Start with MSFS is set up differently: tick it to set it up for " +
		"this copy."
	logonOtherNote   = "Start with Windows runs another copy: tick it to run this one."
	logonOffNote     = "Start with Windows is turned off in Task Manager: tick it to turn it on."
	logonDiffersNote = "Start with Windows runs this copy without the options it was " +
		"started with: untick it and save, then tick it again, to save them as settings."
	// tabletAloneNote is of a -udp the window doesn't write, see udpFor,
	// but shows as the tablet and this PC, see tabletOf.
	tabletAloneNote = "Only the tablet gets the position, not this PC: put 127.0.0.1, " +
		"before its address."
	openAIPEnvNote = openAIPKeyEnv + " is set, and goes before the openAIP key here."
	// savedStart and laterStart start what changed, at once and from the
	// next start.
	savedStart = "Saved: "
	laterStart = "From the next start of SkyDemonConnect: "
)

// settingsWindow is the tray's settings window: the settings, and what
// isn't in their file, Start with MSFS, Start with Windows and the
// updates' channel.
type settingsWindow struct {
	s *liveSettings
	// msfs is Start with MSFS, logon Start with Windows, nil without the
	// exe's own path; updates the updates, nil for none.
	msfs    *msfsStart
	logon   *logonStart
	updates *appupdate.Updates
}

// opened is what the settings window opened with, besides its form.
type opened struct {
	// before is the form as it opened.
	before *win.Form
	// msfs and logon are what the starts showed.
	msfs  msfsState
	logon logonState
	// unchecked: the folder taken couldn't be checked in time.
	unchecked bool
}

// window is the settings window as the settings are now: made anew each
// time it opens, see tray.Options.Settings. Why the file can't be read is
// logged once, not each time it opens, and told at its top.
func (w *settingsWindow) window() *tray.SettingsWindow {
	s := w.s
	now, values, readErr := s.current()
	s.logReadErr(readErr)

	seen := &opened{}

	var notes []string

	switch {
	case errors.Is(readErr, fileio.ErrTooBig):
		notes = append(notes, fmt.Sprintf(tooBigNote, maxSettingsKB))
	case readErr != nil:
		notes = append(notes, unreadableNote)
	case len(now.unused) > 0:
		notes = append(notes, unusedText(now.unused))
	}

	f := &win.Form{
		Title: tray.SettingsTitle,
		Groups: []win.FormGroup{
			w.startGroup(&now, values, seen, &notes),
			w.networkGroup(&now, values, &notes),
			w.routesGroup(&now, values, seen),
			w.accountsGroup(&now, values, &notes),
		},
	}

	if g, ok := w.updatesGroup(values, now.updates, readErr); ok {
		f.Groups = append(f.Groups, g)
	}

	if s.dir != "" {
		f.Button, f.Click = openFileText, s.openFile
	}

	f.Note = strings.Join(notes, " ")
	seen.before = cloneForm(f)

	return &tray.SettingsWindow{
		Form:  f,
		Apply: func(f *win.Form) tray.Told { return w.apply(f, seen) },
	}
}

// cloneForm is a copy of f's fields, to compare with.
func cloneForm(f *win.Form) *win.Form {
	c := *f
	c.Groups = slices.Clone(f.Groups)

	for i := range c.Groups {
		c.Groups[i].Fields = slices.Clone(c.Groups[i].Fields)
	}

	return &c
}

// startGroup is Start with MSFS and Start with Windows, noting at the top
// one set up differently, and whether the EFB page opens with MSFS.
func (w *settingsWindow) startGroup(
	now *config,
	values map[string]string,
	seen *opened,
	notes *[]string,
) win.FormGroup {
	msfs := win.FormField{Kind: win.FieldCheck, Label: labelMSFS}

	if w.msfs == nil {
		msfs.Off = noExeText
	} else {
		seen.msfs = w.msfs.state()

		switch {
		case !seen.msfs.found:
			msfs.Off = msfsNotFoundText
		case seen.msfs.state == exexml.Other:
			*notes = append(*notes, msfsOtherNote)
		}

		msfs.Checked = seen.msfs.state == exexml.Ours
	}

	window := win.FormField{
		Kind: win.FieldCheck, Label: labelWindow, Hint: "in a browser window",
		Off:     w.s.off(optEFBWindow, values),
		Checked: now.efbWindow,
	}

	return win.FormGroup{
		Title: "Start", Fields: []win.FormField{msfs, w.logonField(seen, notes), window},
	}
}

// logonField is Start with Windows, greyed out where it can't be
// changed, see logonStart.off, noting at the top one set up differently.
func (w *settingsWindow) logonField(seen *opened, notes *[]string) win.FormField {
	logon := win.FormField{Kind: win.FieldCheck, Label: labelWindows}

	if w.logon == nil {
		logon.Off = noExeText
	} else if w.logon.off != nil {
		logon.Off = w.logon.off()
	}

	if logon.Off == "" {
		seen.logon = w.logon.state()

		switch seen.logon {
		case logonOther:
			*notes = append(*notes, logonOtherNote)
		case logonTurnedOff:
			*notes = append(*notes, logonOffNote)
		case logonDiffers:
			*notes = append(*notes, logonDiffersNote)
		case logonAbsent, logonOurs:
		}

		// Ticked also while it differs: it runs this copy, which unticking
		// ends.
		logon.Checked = seen.logon == logonOurs || seen.logon == logonDiffers
	}

	return logon
}

// networkGroup is where positions go, the traffic and GDL90, noting at the
// top a tablet that gets them alone. Traffic is greyed out with
// -test-traffic, whose aircraft replace MSFS's.
func (w *settingsWindow) networkGroup(
	now *config,
	values map[string]string,
	notes *[]string,
) win.FormGroup {
	s := w.s

	tablet := win.FormField{
		Kind: win.FieldText, Label: labelTablet, Off: s.off(optUDP, values),
		Text: tabletOf(values[optUDP]), Cue: "empty: this PC and every local network",
		Check: checkTablet,
	}
	if tablet.Off == "" && tabletAlone(values[optUDP]) && !slices.Contains(now.unused, optUDP) {
		*notes = append(*notes, tabletAloneNote)
	}

	traffic := win.FormField{
		Kind: win.FieldCheck, Label: labelTraffic, Hint: "the other aircraft in MSFS",
		Off:     s.off(optNoTraffic, values),
		Checked: !now.noTraffic,
	}

	if traffic.Off == "" && s.started.testTraffic {
		traffic.Off = "-test-traffic given at start"
	}

	gdl := win.FormField{
		Kind: win.FieldCheck, Label: labelGDL90,
		Hint:    "traffic and METARs, for GDL90 Compatible in SkyDemon",
		Off:     s.off(optNoGDL90, values),
		Checked: !now.noGDL90,
	}

	return win.FormGroup{Title: "Network", Fields: []win.FormField{tablet, traffic, gdl}}
}

// routesGroup is SkyDemon routes and the folder SkyDemon saves them to.
// A folder typed in quotes, as Explorer's Copy as path gives it, is taken
// without.
func (w *settingsWindow) routesGroup(
	now *config,
	values map[string]string,
	seen *opened,
) win.FormGroup {
	s := w.s

	return win.FormGroup{Title: "Routes", Fields: []win.FormField{
		{
			Kind: win.FieldCheck, Label: labelRoutes, Hint: "for the avionics and the EFB app",
			Off:     s.off(optNoRoute, values),
			Checked: !now.noRoute,
		},
		{
			Kind:  win.FieldText,
			Label: labelFolder,
			Off:   s.off(optRoutes, values),
			Text:  values[optRoutes],
			Cue:   `SkyDemon's own, SkyDemon\Routes in Documents`,
			Check: func(text string) error {
				var err error

				seen.unchecked, err = checkFolder(typedFolder(text), s.isFolder,
					s.folderWait)

				return err
			},
		},
	}}
}

// accountsGroup is the SimBrief user and the openAIP key, in files of
// their own, with whether new SimBrief plans are imported by themselves,
// noting at the top an openAIP key in the environment, which goes first.
func (w *settingsWindow) accountsGroup(
	now *config, values map[string]string, notes *[]string,
) win.FormGroup {
	s := w.s

	if openAIPEnvKey(s.getenv) != "" {
		*notes = append(*notes, openAIPEnvNote)
	}

	user, userCue := s.fileField(simbriefimport.UserFile, "username or pilot ID")
	key, keyCue := s.fileField(openAIPKeyFile, "API key, from your profile on openaip.net")

	return win.FormGroup{Title: "Accounts", Fields: []win.FormField{
		{
			Kind: win.FieldText, Label: labelSimBrief, Off: s.off("", values),
			Text: user, Cue: userCue,
			Check: func(text string) error {
				if text == "" {
					return nil
				}

				_, err := simbrief.ParseUser(text)

				return err
			},
		},
		{
			Kind: win.FieldCheck, Label: labelNewPlans, Off: s.off(optNoSimBriefAuto, values),
			Checked: !now.noSimBriefAuto,
		},
		{
			Kind: win.FieldText, Label: labelOpenAIP, Off: s.off("", values),
			Text: key, Cue: keyCue,
			Secret: true,
			Check: func(text string) error {
				if text != "" && !validKey(text) {
					return errBadKey
				}

				return nil
			},
		},
	}}
}

// updatesGroup is the updates' channel, ok false without updates.
func (w *settingsWindow) updatesGroup(
	values map[string]string, channel update.Channel, readErr error,
) (win.FormGroup, bool) {
	if w.updates == nil {
		return win.FormGroup{}, false
	}

	off := w.channelOff(values)
	if readErr != nil && off == "" {
		off, channel = appupdate.SettingsOffText, update.Off
	}

	channels := update.Channels()
	choice := win.FormField{
		Kind: win.FieldChoice, Label: labelChannel, Off: off,
		Choices: make([]string, len(channels)), Chosen: slices.Index(channels, channel),
	}

	for i, ch := range channels {
		choice.Choices[i] = ch.Title()
	}

	return win.FormGroup{Title: "Updates", Fields: []win.FormField{choice}}, true
}

// channelOff is why the Channel choice is greyed out, "" for none: why
// Check for updates now can't check, or the setting can't be changed, as
// values, the settings the window read, tell, see liveSettings.off.
func (w *settingsWindow) channelOff(values map[string]string) string {
	if off := w.updates.CheckOff(); off != "" {
		return off
	}

	return w.s.off(optUpdates, values)
}

// openFile opens the settings file, made first if it isn't there, e.g. for
// -name, which has no field of its own. One too large opens too, to be
// made shorter.
func (s *liveSettings) openFile() error {
	path := filepath.Join(s.dir, settingsfile.Name)

	_, err := os.Stat(path)
	if errors.Is(err, fs.ErrNotExist) {
		err = userfolders.WriteAppFile(s.dir, settingsfile.Name, settingsfile.Header)
	}

	if err == nil {
		err = s.open(path)
	}

	if err != nil {
		return fmt.Errorf("couldn't open the settings file %s: %w", path, err)
	}

	return nil
}
