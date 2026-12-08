package main

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/foreflight"
	"github.com/saschagrunert/skydemon-connect/internal/settingsfile"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/targets"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
	"github.com/saschagrunert/skydemon-connect/internal/update"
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

var (
	errTabletAuto = errors.New("don't add a tablet to auto: it then gets every position " +
		"twice; give the tablet alone, or leave the field empty for auto")
	errNoTarget  = errors.New("give the tablet's IP address or host name")
	errNotFull   = errors.New(`give the folder's full path, e.g. D:\SkyDemon\Routes`)
	errNotAnAddr = errors.New("isn't an IP address or host name, e.g. 192.168.1.23")
	errAutoPort  = errors.New(`"auto" takes no port; leave the field empty for auto`)
)

// logReadErr logs err, of reading the settings, unless it was the last
// logged: once again only after another, or after none.
func (s *liveSettings) logReadErr(err error) {
	msg := ""
	if err != nil {
		msg = err.Error()
	}

	s.mu.Lock()
	changed := msg != s.readErr
	s.readErr = msg
	s.mu.Unlock()

	if changed && err != nil {
		s.l.Printf("settings: %v", err)
	}
}

// off is why the item of the option name is greyed out, "" for none: the
// option was given at the start, e.g. by MSFS's entry of an older
// version, which a click on Start with MSFS moves into the settings,
// after which it says so, or there is no folder for settings.
func (s *liveSettings) off(name string) string {
	switch {
	case s.dir == "":
		return noFolderText
	case name == "" || !s.started.given[name]:
		return ""
	case s.started.auto && s.moved.Load() && s.optionsSaved():
		return movedText
	case s.started.auto:
		return fromEntryText
	}

	return "-" + name + " given at start"
}

// balloonCut is text, cut to n bytes with an ellipsis if longer: a
// balloon's bytes, see tray.MaxBalloon, never fewer than its UTF-16
// units.
func balloonCut(text string, n int) string {
	const ellipsis = "…"

	if len(text) <= n {
		return text
	}

	cut := 0

	for i := range text {
		if i > n-len(ellipsis) {
			break
		}

		cut = i
	}

	return text[:cut] + ellipsis
}

// applyUDP sends to value, a -udp checked, from now on, and reports
// whether it could: not with UDP off at the start.
func (s *liveSettings) applyUDP(value string) bool {
	if s.useUDP == nil {
		return false
	}

	spec, err := targets.Parse(value, foreflight.Port)
	if err != nil {
		s.l.Printf("settings: udp=%s: %v", value, err)

		return false
	}

	s.useUDP(spec)

	return true
}

// sendingText says where positions go, to the tablet text, see udpFor.
func sendingText(text string) string {
	value := udpFor(text)

	switch {
	case value == targets.Auto:
		return "Sending to this PC and every local network"
	case isThisPC(value):
		return "Sending to this PC only"
	case strings.EqualFold(value, strings.TrimSpace(text)):
		return "Sending to " + value
	}

	return "Sending to " + strings.TrimSpace(text) + " and this PC"
}

// udpFor is the -udp of the tablet text typed: auto without one, this PC
// and the tablet with one, this PC alone for it, a list, e.g. with ports,
// as it is, and auto in any case as auto.
func udpFor(text string) string {
	text = strings.TrimSpace(text)

	switch {
	case text == "":
		return targets.Auto
	case isAuto(text) && !strings.Contains(text, ","):
		return strings.ToLower(text)
	case strings.Contains(text, ",") || isThisPC(text):
		return text
	}

	return thisPC + "," + text
}

// tabletOf is the tablet's address of a -udp value, as udpFor makes it,
// "" for auto, and the value as it is otherwise.
func tabletOf(value string) string {
	value = strings.TrimSpace(value)
	if value == "" || isAuto(value) {
		return ""
	}

	first, rest, ok := strings.Cut(value, ",")
	first = strings.TrimSpace(first)

	if ok && !strings.Contains(rest, ",") && isThisPC(first) {
		return strings.TrimSpace(rest)
	}

	return value
}

// isThisPC reports whether a -udp target is this PC's address, with the
// port or without.
func isThisPC(target string) bool {
	return target == thisPC || target == thisPC+":"+strconv.Itoa(foreflight.Port)
}

// isAuto reports whether a -udp target is auto, with a port or not.
func isAuto(target string) bool {
	t := strings.ToLower(strings.TrimSpace(target))

	return t == targets.Auto || strings.HasPrefix(t, targets.Auto+":")
}

// checkTablet says what is wrong with the tablet text typed, nil for
// nothing: auto may not come with others, as the tablet would get every
// position twice, and the list must send somewhere.
func checkTablet(text string) error {
	value := udpFor(text)

	list := strings.Split(value, ",")
	if len(list) > 1 && slices.ContainsFunc(list, isAuto) {
		return errTabletAuto
	}

	spec, err := targets.Parse(value, foreflight.Port)

	switch {
	case err != nil && slices.ContainsFunc(list, isAuto):
		return errAutoPort
	case err != nil:
		return fmt.Errorf("%q %w", strings.TrimSpace(text), errNotAnAddr)
	}

	if spec.Empty() {
		return errNoTarget
	}

	return nil
}

// uncheckedText says a routes folder couldn't be checked in time.
const uncheckedText = "not checked as it didn't answer in time"

// folderWait is how long checkFolder waits for a folder's check: one on
// a server that doesn't answer, e.g. a share of a PC switched off, would
// else hold the box, and with it the tray, until Windows gives up.
const folderWait = 2 * time.Second

// checkFolder says what is wrong with a routes folder typed, nil for
// nothing: it must be a full path of a folder there, as isFolder tells,
// or "". A folder isFolder doesn't tell of within wait is taken, and
// reported unchecked.
func checkFolder(text string, isFolder func(string) error, wait time.Duration) (bool, error) {
	if text == "" {
		return false, nil
	}

	if !filepath.IsAbs(text) {
		return false, errNotFull
	}

	checked := make(chan error, 1)

	go func() { checked <- isFolder(text) }()

	select {
	case err := <-checked:
		return false, err
	case <-time.After(wait):
		return true, nil
	}
}

// maskKey shows a key's end only, e.g. "ending in 4f2a", and none of a
// short one.
func maskKey(key string) string {
	if len(key) < keyShown+keyHidden {
		return "hidden"
	}

	return "ending in " + key[len(key)-keyShown:]
}

// fileLine is the first line of the file name in dir, see firstLine, ""
// for none.
func (s *liveSettings) fileLine(name string) string {
	text, err := readAppFile(filepath.Join(s.dir, name))
	if err != nil {
		return ""
	}

	return firstLine(text)
}

// saveFile writes text alone to the file name in dir, or removes the
// file for "". It logs which, never the text.
func (s *liveSettings) saveFile(name, text string) error {
	var err error

	if text == "" {
		err = removeAppFile(s.dir, name)
	} else {
		err = writeAppFile(s.dir, name, text+"\r\n")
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
	labelTablet   = "Tablet address"
	labelTraffic  = "Send traffic"
	labelGDL90    = "Send GDL90"
	labelRoutes   = "SkyDemon routes"
	labelFolder   = "Routes folder"
	labelSimBrief = "SimBrief user"
	labelAuto     = "Import new SimBrief plans"
	labelOpenAIP  = "openAIP key"
	labelChannel  = "Channel"
	openFileText  = "Open settings file"
	// noExeText, of the updates, greys out the starts without the exe's
	// own path too, and msfsNotFoundText Start with MSFS without an MSFS
	// 2024: neither the Microsoft Store's nor Steam's folder is there,
	// which MSFS makes as it first starts. MSFS 2020 doesn't count: its
	// exe.xml isn't written.
	msfsNotFoundText = "MSFS 2024 not found: start it once first"
	// The notes at the top of the window.
	tooBigNote     = "The settings file isn't used: it is over %d KB."
	unreadableNote = "The settings file isn't used: it can't be read, see the log."
	msfsOtherNote  = "Start with MSFS is set up differently: tick it to set it up for " +
		"this copy."
	logonOtherNote = "Start with Windows runs another copy: tick it to run this one."
	logonOffNote   = "Start with Windows is turned off in Task Manager: tick it to turn it on."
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
	updates *appUpdate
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
	// udpOff: the settings turn UDP off, which an empty tablet keeps.
	udpOff bool
}

// window is the settings window as the settings are now: made anew each
// time it opens, see tray.Options.Settings. Why the file can't be read is
// logged once, not each time it opens, and told at its top.
func (w *settingsWindow) window() *tray.SettingsWindow {
	s := w.s
	now, values, readErr := s.current()
	s.logReadErr(readErr)

	saved, has := values["udp"]
	seen := &opened{udpOff: has && strings.TrimSpace(saved) == ""}

	var notes []string

	switch {
	case errors.Is(readErr, fileio.ErrTooBig):
		notes = append(notes, fmt.Sprintf(tooBigNote, maxSettingsKB))
	case readErr != nil:
		notes = append(notes, unreadableNote)
	}

	f := &win.Form{
		Title: tray.SettingsTitle,
		Groups: []win.FormGroup{
			w.startGroup(seen, &notes),
			w.networkGroup(&now, values, seen),
			w.routesGroup(&now, values, seen),
			w.accountsGroup(&now, &notes),
		},
	}

	if g, ok := w.updatesGroup(); ok {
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
// one set up differently.
func (w *settingsWindow) startGroup(seen *opened, notes *[]string) win.FormGroup {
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

	logon := win.FormField{Kind: win.FieldCheck, Label: labelWindows}

	if w.logon == nil {
		logon.Off = noExeText
	} else {
		seen.logon = w.logon.state()

		switch seen.logon {
		case logonOther:
			*notes = append(*notes, logonOtherNote)
		case logonTurnedOff:
			*notes = append(*notes, logonOffNote)
		case logonAbsent, logonOurs:
		}

		logon.Checked = seen.logon == logonOurs
	}

	return win.FormGroup{Title: "Start", Fields: []win.FormField{msfs, logon}}
}

// networkGroup is where positions go, the traffic and GDL90. Traffic is
// greyed out with -test-traffic, whose aircraft replace MSFS's, and it
// and GDL90 while UDP is off, as they go over UDP only.
func (w *settingsWindow) networkGroup(
	now *config,
	values map[string]string,
	seen *opened,
) win.FormGroup {
	s := w.s

	tablet := win.FormField{
		Kind: win.FieldText, Label: labelTablet, Off: s.off("udp"),
		Text: tabletOf(values["udp"]), Cue: "empty: this PC and every local network",
		Check: checkTablet,
	}
	if seen.udpOff {
		tablet.Cue = "empty: UDP stays off"
		tablet.Check = func(text string) error {
			if text == "" {
				return nil
			}

			return checkTablet(text)
		}
	}

	traffic := win.FormField{
		Kind: win.FieldCheck, Label: labelTraffic, Off: s.off("no-traffic"),
		Checked: !now.noTraffic,
	}

	switch {
	case traffic.Off != "":
	case s.started.testTraffic:
		traffic.Off = "-test-traffic given at start"
	case s.started.spec.Empty():
		traffic.Off = "UDP is off"
	}

	gdl := win.FormField{
		Kind: win.FieldCheck, Label: labelGDL90, Off: s.off("no-gdl90"), Checked: !now.noGDL90,
	}
	if gdl.Off == "" && s.started.spec.Empty() {
		gdl.Off = "UDP is off"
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

	return win.FormGroup{Title: "SkyDemon routes", Fields: []win.FormField{
		{
			Kind: win.FieldCheck, Label: labelRoutes, Off: s.off("no-route"),
			Checked: !now.noRoute,
		},
		{
			Kind: win.FieldText, Label: labelFolder, Off: s.off("routes"), Text: values["routes"],
			Cue: `SkyDemon's own, SkyDemon\Routes in Documents`,
			Check: func(text string) error {
				var err error

				seen.unchecked, err = checkFolder(settingsfile.Unquote(text), s.isFolder,
					s.folderWait)

				return err
			},
		},
	}}
}

// accountsGroup is the SimBrief user and the openAIP key, in files of
// their own, with whether new SimBrief plans are imported by themselves,
// noting at the top an openAIP key in the environment, which goes first.
func (w *settingsWindow) accountsGroup(now *config, notes *[]string) win.FormGroup {
	s := w.s

	if s.getenv(openAIPKeyEnv) != "" {
		*notes = append(*notes, openAIPEnvNote)
	}

	return win.FormGroup{Title: "Accounts", Fields: []win.FormField{
		{
			Kind: win.FieldText, Label: labelSimBrief, Off: s.off(""),
			Text: s.fileLine(simbriefUserFile), Cue: "username or pilot ID",
			Check: func(text string) error {
				if text == "" {
					return nil
				}

				_, err := simbrief.ParseUser(text)

				return err
			},
		},
		{
			Kind: win.FieldCheck, Label: labelAuto, Off: s.off("no-simbrief-auto"),
			Checked: !now.noSimBriefAuto,
		},
		{
			Kind: win.FieldText, Label: labelOpenAIP, Off: s.off(""),
			Text: s.fileLine(openAIPKeyFile), Cue: "API key, from your profile on openaip.net",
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
func (w *settingsWindow) updatesGroup() (win.FormGroup, bool) {
	a := w.updates
	if a == nil {
		return win.FormGroup{}, false
	}

	channels := update.Channels()
	choice := win.FormField{
		Kind: win.FieldChoice, Label: labelChannel, Off: a.off(),
		Choices: make([]string, len(channels)), Chosen: slices.Index(channels, a.channel()),
	}

	for i, ch := range channels {
		choice.Choices[i] = ch.Title()
	}

	return win.FormGroup{Title: "Updates", Fields: []win.FormField{choice}}, true
}

// openFile opens the settings file, made first if it isn't there, e.g. for
// -name, which has no field of its own. One too large opens too, to be
// made shorter.
func (s *liveSettings) openFile() error {
	path := filepath.Join(s.dir, settingsfile.Name)

	_, err := os.Stat(path)
	if errors.Is(err, fs.ErrNotExist) {
		err = writeAppFile(s.dir, settingsfile.Name, settingsfile.Header)
	}

	if err == nil {
		err = s.open(path)
	}

	if err != nil {
		return fmt.Errorf("couldn't open the settings file %s: %w", path, err)
	}

	return nil
}
