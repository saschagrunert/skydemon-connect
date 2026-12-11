package update

import (
	"encoding/hex"
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"
)

// The seeds of the fuzz tests run with go test as any test; go test
// -fuzz runs them further, which CI doesn't.

// GitHub's answer of the latest release, whatever it is, is a release
// of a version's tag with its zip and SHA256SUMS, or an error.
func FuzzParseLatest(f *testing.F) {
	f.Add([]byte(`{"tag_name": "v0.7.0", "assets": [{"name": "SkyDemonConnect-v0.7.0.zip", ` +
		`"browser_download_url": "https://github.com/saschagrunert/skydemon-connect/releases/` +
		`download/v0.7.0/SkyDemonConnect-v0.7.0.zip", "size": 10}, {"name": "SHA256SUMS", ` +
		`"browser_download_url": "https://github.com/saschagrunert/skydemon-connect/releases/` +
		`download/v0.7.0/SHA256SUMS", "size": 90}]}`))
	f.Add([]byte(`{"tag_name": "v0.7.0-rc.1", "prerelease": true}`))
	f.Add([]byte(`{`))
	f.Add([]byte(`null`))

	f.Fuzz(func(t *testing.T, b []byte) {
		rel, err := parseLatest(b)
		if err != nil {
			return
		}

		if !rel.Version.Release() || rel.Sums.Name != sumsName || len(rel.Zips) == 0 {
			t.Errorf("%s: %+v", b, rel)
		}
	})
}

// GitHub's list of releases, whatever it is, gives builds of main of
// unstable- tags, newest first, or an error.
func FuzzParseUnstable(f *testing.F) {
	for _, versions := range [][]string{
		{"v0.6.0-12-g95cce61"}, {"v0.6.0-12-g95cce61", "v0.6.0-13-gabcdef0"}, nil,
	} {
		list := make([]releaseJSON, 0, len(versions))
		for _, v := range versions {
			list = append(list, unstable(v))
		}

		b, err := json.Marshal(list)
		if err != nil {
			f.Fatal(err)
		}

		f.Add(b)
	}

	f.Add([]byte(`[{"tag_name": "unstable-x", "prerelease": true}]`))
	f.Add([]byte(`[`))

	f.Fuzz(func(t *testing.T, b []byte) {
		rels, err := parseUnstable(b)
		if err != nil {
			return
		}

		for i, rel := range rels {
			if rel.Tag != unstablePrefix+rel.Version.String() || rel.Sums.Name != sumsName ||
				(i > 0 && rel.Version.Compare(rels[i-1].Version) > 0) {
				t.Errorf("%s: %d: %+v", b, i, rel)
			}
		}
	})
}

// A version parsed prints as it was given, is the same as itself, and
// a release is no build.
func FuzzParseVersion(f *testing.F) {
	for _, s := range []string{
		"v1.2.3", "v1.3.0-rc.1", "v1.2.3-12-g95cce61", "v1.2.3-0-g95cce61", "v1.3.0-rc.1-2-gabc1",
		"dev", "v1.2.3-dirty", "v01.2.3", "v1.2.3-12-g95cce61-dirty", "",
	} {
		f.Add(s)
	}

	f.Fuzz(func(t *testing.T, s string) {
		v, err := ParseVersion(s)
		if err != nil {
			return
		}

		same, _ := ParseVersion(s)
		if v.String() != s || v.Compare(same) != 0 || (v.Release() && v.parts.Build) {
			t.Errorf("%q: %+v", s, v)
		}
	})
}

// A journal, whatever it holds, names files inside the folder only, or
// is an error.
func FuzzReadJournal(f *testing.F) {
	for _, j := range []*Journal{
		{
			From: "v1.0.0", To: "v1.1.0", State: Pending, Replaced: []string{ExeName},
			Added: []string{"docs/new.md"}, Installer: Owner{PID: 1, Started: 2},
		},
		{State: Done, Files: []string{ExeName, DLLName}},
	} {
		b, err := json.Marshal(j)
		if err != nil {
			f.Fatal(err)
		}

		f.Add(b)
	}

	f.Add([]byte(`{"replaced": ["../x"]}`))
	f.Add([]byte(`{`))

	f.Fuzz(func(t *testing.T, b []byte) {
		j, err := parseJournal(b)
		if err != nil {
			return
		}

		for _, list := range [][]string{j.Replaced, j.Added, j.Removed, j.Dirs, j.Files, j.Was} {
			for _, name := range list {
				if !filepath.IsLocal(filepath.FromSlash(name)) || strings.Contains(name, `\`) {
					t.Errorf("%s: %q", b, name)
				}
			}
		}
	})
}

// A SHA-256 that SHA256SUMS, whatever it holds, gives for a name is the
// one of a line of the name, or an error.
func FuzzChecksum(f *testing.F) {
	const name = "b.zip"

	sum := strings.Repeat("0123456789abcdef", 4)

	for _, sums := range []string{
		sum + "  " + name, sum + " *" + name + "\r\n", sum + "  a.zip\n" + sum + "  " + name,
		sum + "  " + name + "\n" + strings.ToUpper(sum) + "  " + name, "xyz  " + name, "",
	} {
		f.Add([]byte(sums))
	}

	f.Fuzz(func(t *testing.T, sums []byte) {
		got, err := checksum(sums, name)
		if err != nil {
			return
		}

		if !strings.Contains(strings.ToLower(string(sums)), hex.EncodeToString(got[:])+" ") ||
			!strings.Contains(string(sums), name) {
			t.Errorf("%q: %x", sums, got)
		}
	})
}
