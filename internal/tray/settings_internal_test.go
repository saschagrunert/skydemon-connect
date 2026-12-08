package tray

import (
	"slices"
	"testing"
)

// Settings… comes after the route's items, with a settings window, then
// Check for updates now, greyed out with why it can't, then Open log.
func TestSettingsItems(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		state menuState
		want  []menuItem
	}{
		{menuState{hasLog: true}, nil},
		{menuState{hasLog: true, settings: true}, []menuItem{{text: settingsText, id: idSettings}}},
		{
			menuState{hasLog: true, settings: true, check: true},
			[]menuItem{{text: settingsText, id: idSettings}, {text: checkText, id: idCheck}},
		},
		{
			menuState{hasLog: true, check: true, checkOff: "development build"},
			[]menuItem{{text: checkText + " (development build)"}},
		},
	} {
		items := menu(&tc.state)

		i := slices.IndexFunc(items, func(m menuItem) bool { return m.id == idLog })
		start := i - len(tc.want)

		if got := items[start:i]; !slices.Equal(got, tc.want) || !items[start-1].separator ||
			items[start-2].text != msfsPlanText {
			t.Errorf("%+v: items %+v, want %+v", tc.state, items, tc.want)
		}
	}
}
