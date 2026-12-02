package update

import (
	"bytes"
	"crypto/ed25519"
	"encoding/base64"
	"errors"
	"slices"
	"testing"
)

// testKey is a test's key of a fixed seed, b repeated: never the app's,
// whose private halves only CI has.
func testKey(b byte) ed25519.PrivateKey {
	return ed25519.NewKeyFromSeed(bytes.Repeat([]byte{b}, ed25519.SeedSize))
}

// The tests' keys: stable, unstable, and another.
func testStable() ed25519.PrivateKey   { return testKey(1) }
func testUnstable() ed25519.PrivateKey { return testKey(2) }
func testOther() ed25519.PrivateKey    { return testKey(3) }

// testKeys are the public halves of testStable and testUnstable.
func testKeys() *Keys {
	return &Keys{
		Stable:   testStable().Public().(ed25519.PublicKey),   //nolint:forcetypeassert // ed25519's
		Unstable: testUnstable().Public().(ed25519.PublicKey), //nolint:forcetypeassert // ed25519's
	}
}

// The app's keys are keys, all different, the stable one's next too,
// which signs releases as the stable one does.
func TestAppKeys(t *testing.T) {
	t.Parallel()

	app := AppKeys()
	if len(app.Stable) != ed25519.PublicKeySize || len(app.Unstable) != ed25519.PublicKeySize ||
		app.Stable.Equal(app.Unstable) {
		t.Errorf("keys %x %x", app.Stable, app.Unstable)
	}

	if len(app.StableNext) != ed25519.PublicKeySize ||
		base64.StdEncoding.EncodeToString(app.StableNext) != stableNext ||
		len(app.Signers(Releases)) != 2 {
		t.Errorf("next stable key %x, signers %x", app.StableNext, app.Signers(Releases))
	}

	all := slices.Concat(app.Signers(Releases), app.Signers(Unstable))
	for i, key := range all {
		if len(key) != ed25519.PublicKeySize ||
			slices.ContainsFunc(all[i+1:], func(o ed25519.PublicKey) bool { return o.Equal(key) }) {
			t.Errorf("key %x of %x", key, all)
		}
	}

	for _, s := range []string{"", "AAAA", "not base64!", base64.StdEncoding.EncodeToString(
		make([]byte, ed25519.PublicKeySize+1))} {
		_, err := ParseKey(s)
		if !errors.Is(err, errKey) {
			t.Errorf("%q: %v", s, err)
		}
	}
}

// A signature of SHA256SUMS exactly, by a key the channel takes, is
// taken; the stable key signs for either channel, the unstable one for
// Unstable only; anything else is ErrSignature.
func TestCheckSignature(t *testing.T) {
	t.Parallel()

	sums := []byte(sum + "  SkyDemonConnect-v1.1.0.zip\n")
	keys := testKeys()

	for _, tc := range []struct {
		name    string
		sig     []byte
		channel Channel
		ok      bool
	}{
		{"stable on releases", Sign(testStable(), sums), Releases, true},
		{"stable on unstable", Sign(testStable(), sums), Unstable, true},
		{"unstable on unstable", Sign(testUnstable(), sums), Unstable, true},
		{"unstable on releases", Sign(testUnstable(), sums), Releases, false},
		{"other key", Sign(testOther(), sums), Unstable, false},
		{"other sums", Sign(testStable(), append(sums, '\n')), Releases, false},
		{"without its newline", bytes.TrimSpace(Sign(testStable(), sums)), Releases, true},
		{"CRLF", append(bytes.TrimSpace(Sign(testStable(), sums)), "\r\n"...), Releases, true},
		{"empty", nil, Releases, false},
		{"not base64", []byte("not a signature"), Releases, false},
		{"short", []byte(base64.StdEncoding.EncodeToString(make([]byte, 63))), Releases, false},
		{"two", append(Sign(testOther(), sums), Sign(testStable(), sums)...), Releases, false},
		{"off", Sign(testStable(), sums), Off, false},
	} {
		err := checkSignature(sums, tc.sig, keys.of(tc.channel))
		if (err == nil) != tc.ok || (err != nil && !errors.Is(err, ErrSignature)) {
			t.Errorf("%s: %v", tc.name, err)
		}
	}
}

// A key rotated: copies of a release before this one trust old alone;
// those since trust old and next, and take a release signed with either,
// so that the secret switches to next at once; a later release trusts
// next and a fresh one, and no longer old. On Unstable, the copies take
// the stable keys too, and the unstable key and its next.
func TestRotation(t *testing.T) {
	t.Parallel()

	sums := []byte(sum + "  SkyDemonConnect-v1.1.0.zip\n")
	old, next, fresh, unstable := testStable(), testOther(), testKey(4), testUnstable()
	pub := func(k ed25519.PrivateKey) ed25519.PublicKey {
		return k.Public().(ed25519.PublicKey) //nolint:forcetypeassert // ed25519's
	}

	before := Keys{Stable: pub(old), Unstable: pub(unstable)}
	since := Keys{Stable: pub(old), StableNext: pub(next), Unstable: pub(unstable)}
	later := Keys{Stable: pub(next), StableNext: pub(fresh), Unstable: pub(unstable)}
	unstableNext := Keys{Stable: pub(old), Unstable: pub(next), UnstableNext: pub(fresh)}

	for _, tc := range []struct {
		name    string
		key     ed25519.PrivateKey
		keys    Keys
		channel Channel
		ok      bool
	}{
		{"before, old", old, before, Releases, true},
		{"before, next", next, before, Releases, false},
		{"since, old", old, since, Releases, true},
		{"since, next", next, since, Releases, true},
		{"since, next on unstable", next, since, Unstable, true},
		{"since, fresh", fresh, since, Releases, false},
		{"later, next", next, later, Releases, true},
		{"later, fresh", fresh, later, Releases, true},
		{"later, old", old, later, Releases, false},
		{"unstable next", fresh, unstableNext, Unstable, true},
		{"unstable next on releases", fresh, unstableNext, Releases, false},
	} {
		err := checkSignature(sums, Sign(tc.key, sums), tc.keys.of(tc.channel))
		if (err == nil) != tc.ok {
			t.Errorf("%s: %v", tc.name, err)
		}
	}

	if got := since.Signers(Releases); len(got) != 2 || len(since.Signers(Unstable)) != 1 {
		t.Errorf("signers %x", got)
	}
}
