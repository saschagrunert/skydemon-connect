package main

import (
	"log"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/exexml"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/settingsfile"
	"github.com/saschagrunert/skydemon-connect/internal/simbriefimport"
	"github.com/saschagrunert/skydemon-connect/internal/targets"
	"github.com/saschagrunert/skydemon-connect/internal/tray"
	"github.com/saschagrunert/skydemon-connect/internal/update"
	"github.com/saschagrunert/skydemon-connect/internal/win"
)

// applied is what applying the settings window did so far: what changed
// at once, what changes from the next start, what Start with MSFS told,
// and what to tell in a box, errors and warnings; and the log, which the
// errors go to as well.
type applied struct {
	log               *log.Logger
	now, later, boxes []string
	msfs              tray.Told
}

// add notes what, which changed, at once with live, else from the next
// start.
func (a *applied) add(what string, live bool) {
	if live {
		a.now = append(a.now, what)
	} else {
		a.later = append(a.later, what)
	}
}

// fail notes err, of a change not made, for the box, and logs it, on one
// line: an error may hold paragraphs, e.g. partlySaved's.
func (a *applied) fail(err error) {
	if a.log != nil {
		msg := strings.ReplaceAll(err.Error(), "\n\n", " ")
		a.log.Printf("settings: %s", strings.ReplaceAll(msg, "\n", " "))
	}

	a.boxes = append(a.boxes, prose.Sentence(err))
}

// fileChange is a change of the settings file: the setting, and what is
// done once it is saved, which returns what changed and whether at once.
type fileChange struct {
	then    func() (string, bool)
	setting settingsfile.Setting
}

// apply makes the changes of f, as OK took it, from seen.before: Start
// with MSFS first, which may move options into the settings file, so
// that the window's changes of the file go after and win; then the
// file's in one write, and what applies at once, the SimBrief user's and
// the openAIP key's files, and Start with Windows. A change that fails
// keeps none of the others from being made. It returns what to tell:
// what changed in a balloon, or in a box with what went wrong.
func (w *settingsWindow) apply(f *win.Form, seen *opened) tray.Told {
	done := applied{log: w.s.l}

	if w.changed(f, seen, labelMSFS) {
		w.applyMSFS(f.Field(labelMSFS).Checked, &done)
	}

	changes := w.fileChanges(f, seen)
	if len(changes) > 0 {
		settings := make([]settingsfile.Setting, len(changes))
		for i, c := range changes {
			settings[i] = c.setting
		}

		err := w.s.save(settings...)
		if err != nil {
			done.fail(err)
		} else {
			for _, c := range changes {
				done.add(c.then())
			}
		}
	}

	w.applyFiles(f, seen, &done)
	w.applyLogon(f, seen, &done)

	return done.told()
}

// applyMSFS ticks Start with MSFS, with on, or unticks it, into done:
// what it tells in a box goes in the box, and its balloon after what else
// changed. Already so, e.g. as changed since the window opened, nothing
// is done.
func (w *settingsWindow) applyMSFS(on bool, done *applied) {
	if (w.msfs.state().state == exexml.Ours) == on {
		return
	}

	told := w.msfs.toggle()

	switch {
	case told.Text == "":
	case told.Title == "":
		done.boxes = append(done.boxes, told.Text)
	default:
		done.msfs = told
	}
}

// applyLogon changes Start with Windows, if changed, into done.
func (w *settingsWindow) applyLogon(f *win.Form, seen *opened, done *applied) {
	if !w.changed(f, seen, labelWindows) {
		return
	}

	what, warning, err := w.logon.change(f.Field(labelWindows).Checked)
	if err != nil {
		done.fail(err)

		return
	}

	done.add(what, true)

	if warning != "" {
		done.boxes = append(done.boxes, warning)
	}
}

// changed reports whether the field labelled label changed since the
// window opened: not one greyed out. The folder in quotes is the same.
func (*settingsWindow) changed(f *win.Form, seen *opened, label string) bool {
	now, before := f.Field(label), seen.before.Field(label)
	if now == nil || before == nil || now.Off != "" {
		return false
	}

	text, was := now.Text, before.Text
	if label == labelFolder {
		text, was = typedFolder(text), typedFolder(was)
	}

	return now.Checked != before.Checked || text != was || now.Chosen != before.Chosen
}

// fileChanges are the changes of f to the settings file, in the order of
// the window.
func (w *settingsWindow) fileChanges(f *win.Form, seen *opened) []fileChange {
	var changes []fileChange

	for _, c := range []struct {
		label  string
		change func(field *win.FormField, seen *opened) fileChange
	}{
		{labelTablet, w.tabletChange},
		{labelTraffic, w.trafficChange},
		{labelGDL90, w.gdl90Change},
		{labelRoutes, w.routesChange},
		{labelFolder, w.folderChange},
		{labelAuto, w.autoChange},
		{labelChannel, w.channelChange},
	} {
		if !w.changed(f, seen, c.label) {
			continue
		}

		// An empty tablet keeps UDP off, as it was.
		if c.label == labelTablet && seen.udpOff && f.Field(labelTablet).Text == "" {
			continue
		}

		changes = append(changes, c.change(f.Field(c.label), seen))
	}

	return changes
}

// tabletChange sends to the tablet typed, alone with this PC, else auto,
// at once while UDP is on.
func (w *settingsWindow) tabletChange(field *win.FormField, _ *opened) fileChange {
	value := udpFor(field.Text)

	return fileChange{
		setting: settingsfile.Setting{Name: optUDP, Value: value, Remove: value == targets.Auto},
		then: func() (string, bool) {
			return lowerFirst(sendingText(field.Text)), w.s.applyUDP(value)
		},
	}
}

// trafficChange turns the traffic on or off, at once while the app asks
// MSFS for it.
func (w *settingsWindow) trafficChange(field *win.FormField, _ *opened) fileChange {
	enable := field.Checked

	return fileChange{
		setting: settingsfile.Setting{
			Name: optNoTraffic, Value: settingsfile.TrueValue, Remove: enable,
		},
		then: func() (string, bool) {
			if w.s.useTraffic != nil {
				w.s.useTraffic(enable)
				w.s.l.Printf("settings: traffic %s", prose.OnOff(enable))
			}

			return "traffic " + prose.OnOff(enable), w.s.useTraffic != nil
		},
	}
}

// gdl90Change turns GDL90 on or off, at once while UDP is on.
func (w *settingsWindow) gdl90Change(field *win.FormField, _ *opened) fileChange {
	return switchChange(field, optNoGDL90, "GDL90", w.s.useGDL90)
}

// switchChange is the change of the option name, which turns off what
// field ticks, told as what, on or off: at once with use, else, nil,
// from the next start.
func switchChange(field *win.FormField, name, what string, use func(on bool)) fileChange {
	enable := field.Checked

	return fileChange{
		setting: settingsfile.Setting{Name: name, Value: settingsfile.TrueValue, Remove: enable},
		then: func() (string, bool) {
			if use != nil {
				use(enable)
			}

			return what + " " + prose.OnOff(enable), use != nil
		},
	}
}

// routesChange turns the routes on or off, from the next start, unless
// that is how this copy runs.
func (w *settingsWindow) routesChange(field *win.FormField, _ *opened) fileChange {
	enable := field.Checked

	return fileChange{
		setting: settingsfile.Setting{
			Name: optNoRoute, Value: settingsfile.TrueValue, Remove: enable,
		},
		then: func() (string, bool) {
			return "SkyDemon routes " + prose.OnOff(enable), enable != w.s.started.noRoute
		},
	}
}

// folderChange sets SkyDemon's Routes folder, from the next start,
// unless it is the one this copy runs with.
func (w *settingsWindow) folderChange(field *win.FormField, seen *opened) fileChange {
	folder := typedFolder(field.Text)

	return fileChange{
		setting: settingsfile.Setting{Name: optRoutes, Value: folder, Remove: folder == ""},
		then: func() (string, bool) {
			what := "routes folder " + folder

			switch {
			case folder == "":
				what = "SkyDemon's own routes folder"
			case seen.unchecked:
				what += " (" + uncheckedText + ")"
			}

			return what, folder == w.s.started.routes
		},
	}
}

// autoChange turns the import of new SimBrief plans on or off, at once
// while the app looks for them.
func (w *settingsWindow) autoChange(field *win.FormField, _ *opened) fileChange {
	return switchChange(field, optNoSimBriefAuto, "importing new SimBrief plans",
		w.s.useAutoImport)
}

// channelChange sets the updates' channel, and checks it at once.
func (w *settingsWindow) channelChange(field *win.FormField, _ *opened) fileChange {
	channel := update.Channels()[field.Chosen]

	return fileChange{
		setting: settingsfile.Setting{
			Name: optUpdates, Value: channel.String(), Remove: channel == update.Releases,
		},
		then: func() (string, bool) {
			if channel == update.Off {
				return "updates off, staying at " + w.updates.Version(), true
			}

			w.updates.CheckNow()

			return "updates: " + channel.Title() + ", checking now", true
		},
	}
}

// applyFiles saves the SimBrief user and the openAIP key, if changed,
// into done.
func (w *settingsWindow) applyFiles(f *win.Form, seen *opened, done *applied) {
	s := w.s

	if w.changed(f, seen, labelSimBrief) {
		s.applySimBrief(f.Field(labelSimBrief).Text, done)
	}

	if !w.changed(f, seen, labelOpenAIP) {
		return
	}

	key := f.Field(labelOpenAIP).Text

	err := s.saveFile(openAIPKeyFile, key)
	if err != nil {
		done.fail(err)

		return
	}

	live := s.keyChanged != nil && s.keyChanged()

	what := "openAIP key " + maskKey(key)
	if key == "" {
		what = "openAIP key removed"
	}

	// The key in the environment goes first, also now, which the window
	// noted at its top, see openAIPEnvNote: the one saved is used
	// without it.
	if s.getenv(openAIPKeyEnv) != "" {
		what += " (" + openAIPKeyEnv + " goes first)"
	}

	done.add(what, live)
}

// applySimBrief saves the SimBrief user, into done, and tells the import
// of new plans, which looks for the new user's latest soon.
func (s *liveSettings) applySimBrief(user string, done *applied) {
	err := s.saveFile(simbriefimport.UserFile, user)

	switch {
	case err != nil:
		done.fail(err)

		return
	case user == "":
		done.add("SimBrief user removed", true)
	default:
		done.add("SimBrief user "+user, true)
	}

	if s.simbriefChanged != nil {
		s.simbriefChanged()
	}
}

// told is what to tell of a: what changed, in a balloon, and then what
// Start with MSFS told; in a box after the errors and warnings, or, as
// information, when too long for a balloon; nothing without either.
// Start with MSFS changed alone tells as it always did.
func (a *applied) told() tray.Told {
	var parts []string

	if len(a.now) > 0 {
		parts = append(parts, savedStart+strings.Join(a.now, ", ")+".")
	}

	if len(a.later) > 0 {
		parts = append(parts, laterStart+strings.Join(a.later, ", ")+".")
	}

	if a.msfs.Text != "" {
		if len(parts) == 0 && len(a.boxes) == 0 {
			return a.msfs
		}

		parts = append(parts, a.msfs.Title+". "+a.msfs.Text)
	}

	text := strings.Join(parts, " ")

	switch {
	case len(a.boxes) > 0:
		return tray.Told{Title: "", Text: strings.TrimSpace(text + "\n\n" +
			strings.Join(a.boxes, "\n\n")), Info: false}
	case len(text) >= balloon.MaxText:
		return tray.Told{Title: "", Text: text, Info: true}
	}

	return tray.Told{Title: tray.SettingsTitle, Text: text, Info: false}
}

// lowerFirst is text with its first letter lower case, to go after
// others, e.g. "Sending to this PC only" as "sending to this PC only";
// "" stays "".
func lowerFirst(text string) string {
	if text == "" {
		return ""
	}

	r, n := utf8.DecodeRuneInString(text)

	return string(unicode.ToLower(r)) + text[n:]
}
