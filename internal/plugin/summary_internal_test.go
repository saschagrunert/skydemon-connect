package plugin

import (
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"testing"
)

// errOther is an error that tells nothing of the package.
var errOther = errors.New("not a folder")

// denied is the error of a look at path that access was denied to.
func denied(path string) error {
	return fmt.Errorf("%s: %w", path, &fs.PathError{Op: "lstat", Path: path, Err: fs.ErrPermission})
}

// A Community folder whose package couldn't be looked at may hold the
// plugin, unlike one that isn't there or holds another package.
func TestUnknownPackage(t *testing.T) {
	t.Parallel()

	community := filepath.Join(t.TempDir(), "Community")
	pkg := filepath.Join(community, Name)

	for _, tc := range []struct {
		name string
		r    Result
		want bool
	}{
		{"up to date", Result{Community: community}, false},
		{"package denied", Result{Community: community, Err: denied(pkg)}, true},
		{"its file denied", Result{
			Community: community, Err: denied(filepath.Join(pkg, "manifest.json")),
		}, true},
		{"Community folder denied", Result{Community: community, Err: denied(community)}, false},
		{"another package", Result{Community: community, Err: denied(pkg + "2")}, false},
		{"not a folder", Result{Community: community, Err: errOther}, false},
		{"no settings", Result{Err: denied(pkg)}, false},
		{"another's", Result{Community: community, Err: denied(pkg), Foreign: true}, false},
		{"update failed", Result{Community: community, Err: denied(pkg), Changed: true}, false},
	} {
		if got := tc.r.unknownPackage(); got != tc.want {
			t.Errorf("%s: %v", tc.name, got)
		}
	}
}

// Summarize tells what the installations' results mean together.
func TestSummarize(t *testing.T) {
	t.Parallel()

	community := filepath.Join(t.TempDir(), "Community")
	pkg := filepath.Join(community, Name)

	upToDate := Result{Community: community}
	installed := Result{Community: community, Changed: true}
	outdated := Result{Community: community, Outdated: true}
	foreign := Result{Community: community, Err: errOther, Foreign: true}
	failed := Result{Community: community, Err: errOther, Changed: true}
	unknown := Result{Community: community, Err: denied(pkg)}
	none := Result{Err: errOther, Missing: true}
	firstFailed := Result{Community: community, Err: errOther, Changed: true, Missing: true}

	for _, tc := range []struct {
		name    string
		results []Result
		want    Summary
	}{
		{"nothing", nil, Summary{}},
		{"no Community folder", []Result{none}, Summary{Missing: true}},
		{"first install failed", []Result{firstFailed}, Summary{
			Later: true, Unsure: true, Missing: true,
		}},
		{"missing in one", []Result{none, upToDate}, Summary{Ours: true, Unsure: true}},
		{"up to date", []Result{upToDate}, Summary{Ours: true, Unsure: true, Current: true}},
		{"installed", []Result{installed}, Summary{
			Ours: true, Unsure: true, Installed: true, Current: true,
		}},
		// The other installation may still run the plugin as it was.
		{"installed, one unknown", []Result{installed, unknown}, Summary{
			Later: true, Ours: true, Unsure: true, Installed: true,
		}},
		{"installed, one without settings", []Result{installed, none}, Summary{
			Ours: true, Unsure: true, Installed: true,
		}},
		{"outdated", []Result{outdated}, Summary{Later: true, Ours: true, Unsure: true}},
		{"foreign", []Result{foreign, none}, Summary{Foreign: true, Unsure: true}},
		{"foreign and ours", []Result{foreign, upToDate}, Summary{Ours: true, Unsure: true}},
		{"failed", []Result{failed}, Summary{Later: true, Unsure: true}},
		{"unknown", []Result{unknown}, Summary{Later: true, Unsure: true}},
	} {
		if got := Summarize(tc.results); got != tc.want {
			t.Errorf("%s: %+v, want %+v", tc.name, got, tc.want)
		}
	}
}
