package plugin

import (
	"errors"
	"io/fs"
	"testing"
)

var errAsk = errors.New("access denied")

// A folder that can't be told safe, as asking it failed, isn't: refused
// as untrusted, but one that is gone isn't, so that it is asked again.
// One a link, or that others may change, is refused as such, and where a
// link leads too.
func TestCheckWith(t *testing.T) {
	t.Parallel()

	const p = `C:\Community\pkg`

	answer := func(who []string, err error) func(string) ([]string, error) {
		return func(string) ([]string, error) { return who, err }
	}

	linked := func(link bool, err error) func(string) (bool, error) {
		return func(string) (bool, error) { return link, err }
	}

	users := []string{"Users"}

	for _, tc := range []struct {
		name   string
		linked func(string) (bool, error)
		others func(string) ([]string, error)
		want   []error
	}{
		{"safe", linked(false, nil), answer(nil, nil), nil},
		{"a link", linked(true, nil), answer(nil, nil), []error{errUnsafeLink}},
		{"link unknown", linked(false, errAsk), answer(nil, nil), []error{errUntrusted, errAsk}},
		{"gone", linked(false, fs.ErrNotExist), answer(nil, nil), []error{fs.ErrNotExist}},
		{"others", linked(false, nil), answer(users, nil), []error{errUntrusted}},
		{"others unknown", linked(false, nil), answer(nil, errAsk), []error{errUntrusted, errAsk}},
	} {
		inst := installing{community: `C:\Community`, owners: &Owners{
			Linked: tc.linked, Others: tc.others, Above: tc.others,
		}, held: nil}

		for _, err := range []error{inst.checkOne(p), inst.checkAbove(p)} {
			if (err == nil) != (tc.want == nil) {
				t.Errorf("%s: %v, want %v", tc.name, err, tc.want)
			}

			for _, want := range tc.want {
				if !errors.Is(err, want) {
					t.Errorf("%s: %v, want %v", tc.name, err, want)
				}
			}
		}

		// Gone is no refusal: asked again, as are others.
		if tc.name == "gone" && errors.Is(inst.checkOne(p), errUntrusted) {
			t.Errorf("gone: refused")
		}
	}

	for _, tc := range []struct {
		name  string
		above func(string) ([]string, error)
		want  error
	}{
		{"leads nowhere", answer(nil, fs.ErrNotExist), nil},
		{"safe", answer(nil, nil), nil},
		{"others", answer(users, nil), errUntrusted},
		{"unknown", answer(nil, errAsk), errUntrusted},
	} {
		inst := installing{community: `C:\Community`, owners: &Owners{
			Linked: nil, Others: nil, Above: tc.above,
		}, held: nil}

		err := inst.whereLeads(p)
		if (tc.want == nil && err != nil) || !errors.Is(err, tc.want) {
			t.Errorf("leads, %s: %v, want %v", tc.name, err, tc.want)
		}
	}
}
