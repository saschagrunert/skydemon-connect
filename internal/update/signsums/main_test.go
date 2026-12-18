package main

import (
	"bytes"
	"crypto/ed25519"
	"encoding/base64"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/update"
)

const (
	sums = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef  " +
		"SkyDemonConnect-v1.2.0.zip\n"
	// build is the version of a build of main, after v1.2.0.
	build = "v1.2.0-3-gabc1234"
)

// sumsOf is sums, of the zip of version instead.
func sumsOf(version string) string { return strings.Replace(sums, "v1.2.0", version, 1) }

// The seeds of the tests' keys, never the app's: stable, unstable, and
// the next of each.
func stableSeed() []byte       { return bytes.Repeat([]byte{1}, ed25519.SeedSize) }
func unstableSeed() []byte     { return bytes.Repeat([]byte{2}, ed25519.SeedSize) }
func nextSeed() []byte         { return bytes.Repeat([]byte{3}, ed25519.SeedSize) }
func unstableNextSeed() []byte { return bytes.Repeat([]byte{4}, ed25519.SeedSize) }

// pub is the public half of the key of seed.
func pub(seed []byte) ed25519.PublicKey {
	return ed25519.NewKeyFromSeed(seed).Public().(ed25519.PublicKey) //nolint:forcetypeassert // ed25519's
}

// keys are the public halves of the tests' keys.
func keys() update.Keys {
	return update.Keys{
		Stable:       pub(stableSeed()),
		Unstable:     pub(unstableSeed()),
		StableNext:   pub(nextSeed()),
		UnstableNext: pub(unstableNextSeed()),
	}
}

// env is a getenv with the keys of seeds, base64, a line each.
func env(seeds ...[]byte) func(string) string {
	return func(name string) string {
		if name != keyEnv {
			return ""
		}

		var s strings.Builder
		for _, seed := range seeds {
			s.WriteString(base64.StdEncoding.EncodeToString(seed) + "\n")
		}

		return s.String()
	}
}

// A key of the channel, its own or its next, signs SHA256SUMS of the
// version's zip, of a release or a pre-release on releases and of a build
// on unstable, and the signature checks out with its public half; the
// key isn't printed, its public half is.
func TestRun(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		channel, version string
		seed             []byte
	}{
		{"releases", "v1.2.0", stableSeed()},
		{"releases", "v1.3.0-rc.1", nextSeed()},
		{"unstable", build, unstableSeed()},
		{"unstable", "v1.3.0-rc.1-2-gabcd", unstableNextSeed()},
	} {
		path := filepath.Join(t.TempDir(), "SHA256SUMS")
		text := sumsOf(tc.version)

		err := os.WriteFile(path, []byte(text), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		var out bytes.Buffer

		err = run([]string{tc.channel, tc.version, path}, env(tc.seed), keys(), &out)
		if err != nil {
			t.Fatalf("%s: %v", tc.channel, err)
		}

		sig, err := os.ReadFile(filepath.Join(filepath.Dir(path), update.SigName))
		if err != nil {
			t.Fatal(err)
		}

		b, err := base64.StdEncoding.DecodeString(strings.TrimSpace(string(sig)))
		if err != nil || !ed25519.Verify(pub(tc.seed), []byte(text), b) ||
			string(sig) != base64.StdEncoding.EncodeToString(b)+"\n" {
			t.Errorf("%s: signature %q %v", tc.channel, sig, err)
		}

		if strings.Contains(out.String(), base64.StdEncoding.EncodeToString(tc.seed)) ||
			!strings.Contains(out.String(), base64.StdEncoding.EncodeToString(pub(tc.seed))) {
			t.Errorf("%s: the key printed, or not its public half: %s", tc.channel, out.String())
		}
	}
}

// No key, one that isn't, two, the other channel's, another file or
// version, a version not of the channel's kind, or a channel that isn't
// one, is an error, and nothing is signed.
func TestRunRefuses(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, channel, version, sums string
		seeds                        [][]byte
		want                         error
	}{
		{"no key", "releases", "v1.2.0", sums, nil, errNoKey},
		{"short key", "releases", "v1.2.0", sums, [][]byte{stableSeed()[:16]}, errKey},
		{"two keys", "releases", "v1.2.0", sums, [][]byte{stableSeed(), nextSeed()}, errKey},
		{"unstable key", "releases", "v1.2.0", sums, [][]byte{unstableSeed()}, errWrong},
		{"next of unstable", "releases", "v1.2.0", sums, [][]byte{unstableNextSeed()}, errWrong},
		{"stable key", "unstable", build, sumsOf(build), [][]byte{stableSeed()}, errWrong},
		{"next of stable", "unstable", build, sumsOf(build), [][]byte{nextSeed()}, errWrong},
		{"build on releases", "releases", build, sumsOf(build), [][]byte{stableSeed()}, errKind},
		{"release on unstable", "unstable", "v1.2.0", sums, [][]byte{unstableSeed()}, errKind},
		{"pre-release on unstable", "unstable", "v1.2.0-rc.1", sumsOf("v1.2.0-rc.1"), [][]byte{unstableSeed()}, errKind},
		{"channel", "off", "v1.2.0", sums, [][]byte{stableSeed()}, errChannel},
		{"other version", "releases", "v1.2.1", sums, [][]byte{stableSeed()}, errSums},
		{"two lines", "releases", "v1.2.0", sums + sums, [][]byte{stableSeed()}, errSums},
		{"no newline", "releases", "v1.2.0", strings.TrimSpace(sums), [][]byte{stableSeed()}, errSums},
		{"not a version", "releases", "dev", sums, [][]byte{stableSeed()}, update.ErrNoVersion},
	} {
		path := filepath.Join(t.TempDir(), "SHA256SUMS")

		err := os.WriteFile(path, []byte(tc.sums), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		var out bytes.Buffer

		err = run([]string{tc.channel, tc.version, path}, env(tc.seeds...), keys(), &out)

		_, statErr := os.Stat(filepath.Join(filepath.Dir(path), update.SigName))
		if !errors.Is(err, tc.want) || statErr == nil {
			t.Errorf("%s: %v, signature %v", tc.name, err, statErr)
		}

		for _, seed := range tc.seeds {
			if strings.Contains(err.Error(), base64.StdEncoding.EncodeToString(seed)) {
				t.Errorf("%s: the key in the error: %v", tc.name, err)
			}
		}
	}

	for _, args := range [][]string{nil, {"releases", "v1.2.0"}, {"-generate"}, {"a", "b", "c", "d"}} {
		err := run(args, env(stableSeed()), keys(), &bytes.Buffer{})
		if !errors.Is(err, errUsage) {
			t.Errorf("%q: %v", args, err)
		}
	}
}

// -generate writes a new key's seed to a new file that only its owner
// may read, and prints its public half, not the seed; a file there is
// kept.
func TestGenerate(t *testing.T) {
	t.Parallel()

	path := filepath.Join(t.TempDir(), "next.key")

	var out bytes.Buffer

	err := run([]string{"-generate", path}, env(), keys(), &out)
	if err != nil {
		t.Fatal(err)
	}

	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}

	key, err := privateKey(string(b))
	if err != nil {
		t.Fatalf("seed %v", err)
	}

	seed := base64.StdEncoding.EncodeToString(key.Seed())
	if strings.Contains(out.String(), seed) ||
		!strings.Contains(out.String(), base64.StdEncoding.EncodeToString(pub(key.Seed()))) {
		t.Errorf("printed %q", out.String())
	}

	info, err := os.Stat(path)
	if err != nil || (runtime.GOOS != "windows" && info.Mode().Perm() != seedMode) {
		t.Errorf("mode %v %v", info.Mode(), err)
	}

	err = run([]string{"-generate", path}, env(), keys(), &out)

	again, readErr := os.ReadFile(path)
	if !errors.Is(err, fs.ErrExist) || readErr != nil || !bytes.Equal(again, b) {
		t.Errorf("overwritten: %v %v", err, readErr)
	}

	// Two keys are two.
	other := filepath.Join(t.TempDir(), "other.key")

	err = run([]string{"-generate", other}, env(), keys(), &out)
	if err != nil {
		t.Fatal(err)
	}

	b2, err := os.ReadFile(other)
	if err != nil || bytes.Equal(b, b2) {
		t.Errorf("the same key twice: %v", err)
	}
}
