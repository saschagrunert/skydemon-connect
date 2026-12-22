package tray

import "github.com/saschagrunert/skydemon-connect/internal/win"

// Settings… and Check for updates now, portable as the rest of the menu.

// SettingsWindow is what Settings… shows and does, see Options.Settings.
type SettingsWindow struct {
	// Form is the window's fields, which OK fills in.
	Form *win.Form
	// Apply makes the changes of Form, once OK took it, and returns what
	// to tell. It runs on the tray's thread, and must not block for long.
	Apply func(f *win.Form) Told
}

// Told is what to tell: a balloon of Title and Text, or, without a Title,
// a box of Text, an error's unless Info or Warns; nothing without a Text.
type Told struct {
	Title, Text string
	// Info shows the box as information, e.g. of changes too many for a
	// balloon.
	Info bool
	// Warns shows the box as a warning: what was asked is done, but e.g.
	// the exe is where it won't stay.
	Warns bool
	// Restart: a change waits for the app's next start, so the tray asks
	// whether to restart it now, see Options.Restart.
	Restart bool
}

// Command is an item of the menu that the app runs, see
// Options.CheckUpdates.
type Command struct {
	// Run runs it, and returns what to tell in a balloon, "" for nothing.
	Run func() string
	// Off, if set, greys the item out, and says why.
	Off string
}

// Texts of the settings and the updates.
const (
	settingsText = "Settings…"
	// SettingsTitle is the settings window's title, and that of its
	// balloons.
	SettingsTitle = "SkyDemonConnect settings"
	// restartNowText asks whether to restart the app, see Told.Restart.
	restartNowText = "Restart SkyDemonConnect now? SkyDemon loses the position for some " +
		"seconds."
	// checkText is Check for updates now, UpdatesTitle the title of what
	// the updates tell.
	checkText    = "Check for updates now"
	UpdatesTitle = "SkyDemonConnect updates"
)

// settingsItems are Settings…, with settings, and Check for updates now,
// with a check, greyed out with why it can't, for menu.
func settingsItems(s *menuState) []menuItem {
	var items []menuItem

	if s.settings {
		items = append(items, menuItem{text: settingsText, id: idSettings})
	}

	switch {
	case !s.check:
	case s.checkOff != "":
		items = append(items, menuItem{text: checkText + " (" + s.checkOff + ")"})
	default:
		items = append(items, menuItem{text: checkText, id: idCheck})
	}

	return items
}
