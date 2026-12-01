package tray

import (
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/exexml"
)

// The Settings submenu, portable as the rest of the menu.

// Setting is an item of the tray's Settings submenu.
type Setting struct {
	// Change changes the setting, to the text typed in Ask's box if set,
	// and returns what to tell in a balloon, "" for nothing; an error is
	// shown in a box. It runs on the tray's thread, and must not block
	// for long.
	Change func(text string) (string, error)
	// Ask, if set, asks for a text in a box first; Cancel changes
	// nothing.
	Ask *Ask
	// Text is the item's text, and Off, if set, why it is greyed out, e.g.
	// "-udp given at start".
	Text, Off string
	// Checked ticks the item.
	Checked bool
}

// Ask is what a Setting's box asks for.
type Ask struct {
	// Check, if set, says what is wrong with a text before the box takes
	// it: the box then tells, and stays open.
	Check func(text string) error
	// Title is the box's title, Prompt the text above the field, which
	// starts with Text.
	Title, Prompt, Text string
	// Secret hides what is typed, e.g. a key.
	Secret bool
}

// Settings texts.
const (
	settingsText  = "Settings"
	settingsTitle = "SkyDemonConnect settings"
	// addedSaved comes before the options Start with MSFS saved as
	// settings, if it saved any, and addedSkipped before those of the old
	// entry it left out, as the settings have others; the counts stand in
	// for them where they are too long for the balloon.
	addedSaved        = "Saved as settings: "
	addedSkipped      = "Left out, as the settings have others: "
	addedSavedCount   = "Options saved as settings: %d. "
	addedSkippedCount = "Options left out, as the settings have others: %d (see the log). "
	// maxBalloon is the size of NOTIFYICONDATAW's szInfo, with its NUL: a
	// balloon's text is shorter, counted in bytes to be safe.
	maxBalloon = 256
)

// settingsMenu are the Settings submenu's items, each of settings, by
// its place, idSettings and up; greyed out, an item says why, without
// its ellipsis, as the other items do.
func settingsMenu(settings []Setting) []menuItem {
	items := make([]menuItem, 0, len(settings))

	for i, s := range settings {
		if s.Off != "" {
			items = append(items, menuItem{
				text: strings.TrimSuffix(s.Text, "…") + " (" + s.Off + ")",
			})

			continue
		}

		items = append(items, menuItem{text: s.Text, id: idSettings + i, checked: s.Checked})
	}

	return items
}

// settingOf is the setting of the command cmd, nil for none.
func settingOf(settings []Setting, cmd int) *Setting {
	for i := range settings {
		if cmd == idSettings+i {
			return &settings[i]
		}
	}

	return nil
}

// settingsItem is the Settings item, if there are settings, for menu.
func settingsItem(s *menuState) []menuItem {
	if !s.settings {
		return nil
	}

	return []menuItem{{text: settingsText, settings: true}}
}

// startState is what Start with MSFS shows, of the exe.xml entry's state
// for -auto alone: an entry of ours counts as set up differently while
// the settings lack the options this copy was started with, saved, which
// a click saves.
func startState(entry exexml.State, saved bool) exexml.State {
	if entry == exexml.Ours && !saved {
		return exexml.Other
	}

	return entry
}
