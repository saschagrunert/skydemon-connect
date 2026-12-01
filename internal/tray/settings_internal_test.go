package tray

import (
	"slices"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/exexml"
)

// Each setting is an item of its own ID, ticked as it says; one greyed
// out says why, without its ellipsis.
func TestSettingsMenu(t *testing.T) {
	t.Parallel()

	settings := []Setting{
		{Text: "Send to a tablet…"},
		{Text: "Send traffic", Checked: true},
		{Text: "SkyDemon routes", Off: "-no-route given at start", Checked: true},
		{Text: "openAIP key…", Off: "no folder for settings"},
	}

	want := []menuItem{
		{text: "Send to a tablet…", id: idSettings},
		{text: "Send traffic", id: idSettings + 1, checked: true},
		{text: "SkyDemon routes (-no-route given at start)"},
		{text: "openAIP key (no folder for settings)"},
	}

	if got := settingsMenu(settings); !slices.Equal(got, want) {
		t.Errorf("items %+v, want %+v", got, want)
	}

	for _, tc := range []struct {
		cmd  int
		want int
	}{
		{idSettings, 0},
		{idSettings + 3, 3},
		{idSettings + 4, -1},
		{idSettings - 1, -1},
		{idLog, -1},
		{idQuit, -1},
	} {
		got := settingOf(settings, tc.cmd)

		switch {
		case tc.want < 0 && got != nil:
			t.Errorf("command %d: %+v, want none", tc.cmd, got)
		case tc.want >= 0 && got != &settings[tc.want]:
			t.Errorf("command %d: %+v, want setting %d", tc.cmd, got, tc.want)
		}
	}
}

// The Settings submenu comes after Start with MSFS, only with settings.
func TestMenuSettings(t *testing.T) {
	t.Parallel()

	for _, has := range []bool{false, true} {
		items := menu(&menuState{settings: has, hasLog: true})

		i := slices.IndexFunc(items, func(m menuItem) bool { return m.settings })

		switch {
		case !has && i >= 0:
			t.Errorf("without settings: %+v", items)
		case has && (i < 1 || items[i].text != settingsText || items[i+1].id != idLog ||
			items[i-1].text != noExeText):
			t.Errorf("with settings: %+v", items)
		}
	}
}

// An entry of ours counts as set up differently until the settings hold
// this copy's options; the other states stay.
func TestStartState(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		entry exexml.State
		saved bool
		want  exexml.State
	}{
		{exexml.Ours, true, exexml.Ours},
		{exexml.Ours, false, exexml.Other},
		{exexml.Other, true, exexml.Other},
		{exexml.Other, false, exexml.Other},
		{exexml.Absent, true, exexml.Absent},
		{exexml.Absent, false, exexml.Absent},
	} {
		if got := startState(tc.entry, tc.saved); got != tc.want {
			t.Errorf("startState(%v, saved %v) = %v, want %v", tc.entry, tc.saved, got, tc.want)
		}
	}
}

// The Updates submenu's items are as Settings', from idUpdates, with the
// channels a choice of one, and a line before Check now.
func TestUpdatesMenu(t *testing.T) {
	t.Parallel()

	updates := []Setting{
		{Text: "Releases", Radio: true},
		{Text: "Unstable", Radio: true, Checked: true},
		{Text: "Off", Radio: true},
		{Text: "Check now", Separate: true},
	}

	want := []menuItem{
		{text: "Releases", id: idUpdates, radio: true},
		{text: "Unstable", id: idUpdates + 1, radio: true, checked: true},
		{text: "Off", id: idUpdates + 2, radio: true},
		{text: "Check now", id: idUpdates + 3, separate: true},
	}

	items := updatesMenu(updates)
	if !slices.Equal(items, want) {
		t.Errorf("items %+v\nwant %+v", items, want)
	}

	first, last, checked, ok := radioGroup(items)
	if !ok || first != idUpdates || last != idUpdates+2 || checked != idUpdates+1 {
		t.Errorf("radio group %d %d %d %v", first, last, checked, ok)
	}

	if s := itemOf(updates, idUpdates+3, idUpdates); s != &updates[3] {
		t.Errorf("Check now is %+v", s)
	}

	if s := itemOf(updates, idSettings, idUpdates); s != nil {
		t.Errorf("a setting's command is %+v", s)
	}

	// Greyed out, nothing is ticked.
	for i := range updates {
		updates[i].Off = "development build"
	}

	items = updatesMenu(updates)
	if _, _, _, ok := radioGroup(items); ok || items[0].text != "Releases (development build)" ||
		!items[3].separate {
		t.Errorf("greyed out: %+v", items)
	}

	// The submenu comes after Settings, before Open log.
	menuItems := menu(&menuState{settings: true, updates: true, hasLog: true})

	i := slices.IndexFunc(menuItems, func(m menuItem) bool { return m.updates })
	if i < 1 || !menuItems[i-1].settings || menuItems[i].text != updatesText ||
		menuItems[i+1].id != idLog {
		t.Errorf("menu %+v", menuItems)
	}

	menuItems = menu(&menuState{hasLog: true})
	if slices.ContainsFunc(menuItems, func(m menuItem) bool { return m.updates }) {
		t.Errorf("Updates without items: %+v", menuItems)
	}
}
