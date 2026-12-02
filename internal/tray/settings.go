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
	// Checked ticks the item: with Radio, as the one of a choice, of the
	// items next to it with Radio too. Separate puts a line before it.
	Checked, Radio, Separate bool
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

// SavedOptions are what Options.SaveOptions did, each option as the
// settings have it, e.g. "udp=127.0.0.1,192.168.1.23": Saved are the
// options it saved as settings, Skipped those of the entries it left
// out, as the settings have others, and Dropped those of the entries
// that can't be read, as they are, e.g. "-nope", which go with the
// entry.
type SavedOptions struct {
	Saved, Skipped, Dropped []string
}

// Settings texts.
const (
	settingsText  = "Settings"
	settingsTitle = "SkyDemonConnect settings"
	// updatesText is the Updates submenu, updatesTitle the title of its
	// balloons, and of what the updates tell.
	updatesText  = "Updates"
	updatesTitle = "SkyDemonConnect updates"
	// addedSaved comes before the options Start with MSFS saved as
	// settings, if it saved any, and addedSkipped before those of the old
	// entry it left out, as the settings have others, and addedDropped
	// before those it dropped, as they can't be read; the counts stand in
	// for them where they are too long for the balloon.
	addedSaved        = "Saved as settings: "
	addedSkipped      = "Left out, as the settings have others: "
	addedDropped      = "Dropped, as they can't be read: "
	addedSavedCount   = "Options saved as settings: %d. "
	addedSkippedCount = "Options left out, as the settings have others: %d (see the log). "
	addedDroppedCount = "Options dropped, as they can't be read: %d (see the log). "
	// MaxBalloon is the size of NOTIFYICONDATAW's szInfo, with its NUL: a
	// balloon's text is shorter, counted in bytes to be safe.
	MaxBalloon = 256
)

// settingsMenu are the Settings submenu's items, each of settings, by
// its place, idSettings and up; greyed out, an item says why, without
// its ellipsis, as the other items do.
func settingsMenu(settings []Setting) []menuItem { return subMenu(settings, idSettings) }

// updatesMenu are the Updates submenu's items, as settingsMenu's, from
// idUpdates.
func updatesMenu(updates []Setting) []menuItem { return subMenu(updates, idUpdates) }

// subMenu are a submenu's items, of settings, from the command first.
func subMenu(settings []Setting, first int) []menuItem {
	items := make([]menuItem, 0, len(settings))

	for i, s := range settings {
		if s.Off != "" {
			items = append(items, menuItem{
				text:     strings.TrimSuffix(s.Text, "…") + " (" + s.Off + ")",
				separate: s.Separate,
			})

			continue
		}

		items = append(items, menuItem{
			text: s.Text, id: first + i, checked: s.Checked, radio: s.Radio, separate: s.Separate,
		})
	}

	return items
}

// settingOf is the setting of the command cmd, nil for none.
func settingOf(settings []Setting, cmd int) *Setting { return itemOf(settings, cmd, idSettings) }

// itemOf is the item of the command cmd, of a submenu of settings from
// the command first, nil for none.
func itemOf(settings []Setting, cmd, first int) *Setting {
	for i := range settings {
		if cmd == first+i {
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

// updatesItem is the Updates item, if there are updates, for menu.
func updatesItem(s *menuState) []menuItem {
	if !s.updates {
		return nil
	}

	return []menuItem{{text: updatesText, updates: true}}
}

// radioGroup is the commands of the first and the last of items with
// radio, which must follow each other, and the one ticked, if any: ok
// false without one.
func radioGroup(items []menuItem) (int, int, int, bool) {
	first, last, checked := 0, 0, 0

	for _, item := range items {
		if !item.radio || item.id == 0 {
			continue
		}

		if first == 0 {
			first = item.id
		}

		last = item.id

		if item.checked {
			checked = item.id
		}
	}

	return first, last, checked, checked != 0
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
