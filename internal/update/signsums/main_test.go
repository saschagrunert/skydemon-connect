package main

import (
	"bytes"
	"crypto/ed25519"
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/update"
)

const sums = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef  " +
	"SkyDemonConnect-v1.2.0.zip\n"

// The seeds of the tests' keys, never the app's.
func stableSeed() []byte   { return bytes.Repeat([]byte{1}, ed25519.SeedSize) }
func unstableSeed() []byte { return bytes.Repeat([]byte{2}, ed25519.SeedSize) }

// keys are the public halves of the tests' keys.
func keys() update.Keys {
	pub := func(seed []byte) ed25519.PublicKey {
		return ed25519.NewKeyFromSeed(seed).Public().(ed25519.PublicKey) //nolint:forcetypeassert // ed25519's
	}

	return update.Keys{Stable: pub(stableSeed()), Unstable: pub(unstableSeed())}
}

// env is a getenv with the key of seed, base64.
func env(seed []byte) func(string) string {
	return func(name string) string {
		if name != keyEnv || seed == nil {
			return ""
		}

		return base64.StdEncoding.EncodeToString(seed)
	}
}

// The channel's key signs SHA256SUMS of the version's zip, and the
// signature checks out with its public half; the key isn't printed.
func TestRun(t *testing.T) {
	t.Parallel()

	for channel, seed := range map[string][]byte{"releases": stableSeed(), "unstable": unstableSeed()} {
		path := filepath.Join(t.TempDir(), "SHA256SUMS")

		err := os.WriteFile(path, []byte(sums), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		var out bytes.Buffer

		err = run([]string{channel, "v1.2.0", path}, env(seed), keys(), &out)
		if err != nil {
			t.Fatalf("%s: %v", channel, err)
		}

		sig, err := os.ReadFile(filepath.Join(filepath.Dir(path), update.SigName))
		if err != nil {
			t.Fatal(err)
		}

		pub, _ := ed25519.NewKeyFromSeed(seed).Public().(ed25519.PublicKey)

		b, err := base64.StdEncoding.DecodeString(strings.TrimSpace(string(sig)))
		if err != nil || !ed25519.Verify(pub, []byte(sums), b) {
			t.Errorf("%s: signature %q %v", channel, sig, err)
		}

		if strings.Contains(out.String(), base64.StdEncoding.EncodeToString(seed)) {
			t.Errorf("%s: the key printed: %s", channel, out.String())
		}
	}
}

// No key, one that isn't, the other channel's, another file or version,
// or a channel that isn't one, is an error, and nothing is signed.
func TestRunRefuses(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, channel, version, sums string
		seed                         []byte
		want                         error
	}{
		{"no key", "releases", "v1.2.0", sums, nil, errNoKey},
		{"short key", "releases", "v1.2.0", sums, stableSeed()[:16], errKey},
		{"unstable key", "releases", "v1.2.0", sums, unstableSeed(), errWrong},
		{"stable key", "unstable", "v1.2.0", sums, stableSeed(), errWrong},
		{"channel", "off", "v1.2.0", sums, stableSeed(), errChannel},
		{"other version", "releases", "v1.2.1", sums, stableSeed(), errSums},
		{"two lines", "releases", "v1.2.0", sums + sums, stableSeed(), errSums},
		{"no newline", "releases", "v1.2.0", strings.TrimSpace(sums), stableSeed(), errSums},
		{"not a version", "releases", "dev", sums, stableSeed(), update.ErrNoVersion},
	} {
		path := filepath.Join(t.TempDir(), "SHA256SUMS")

		err := os.WriteFile(path, []byte(tc.sums), 0o600)
		if err != nil {
			t.Fatal(err)
		}

		var out bytes.Buffer

		err = run([]string{tc.channel, tc.version, path}, env(tc.seed), keys(), &out)

		_, statErr := os.Stat(filepath.Join(filepath.Dir(path), update.SigName))
		if !errors.Is(err, tc.want) || statErr == nil {
			t.Errorf("%s: %v, signature %v", tc.name, err, statErr)
		}

		if tc.seed != nil &&
			strings.Contains(err.Error(), base64.StdEncoding.EncodeToString(tc.seed)) {
			t.Errorf("%s: the key in the error: %v", tc.name, err)
		}
	}
}
