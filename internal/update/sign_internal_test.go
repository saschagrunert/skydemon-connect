package update

import (
	"bytes"
	"crypto/ed25519"
	"encoding/base64"
	"errors"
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

// The app's keys are keys, two different ones.
func TestAppKeys(t *testing.T) {
	t.Parallel()

	k := AppKeys()
	if len(k.Stable) != ed25519.PublicKeySize || len(k.Unstable) != ed25519.PublicKeySize ||
		k.Stable.Equal(k.Unstable) {
		t.Errorf("keys %x %x", k.Stable, k.Unstable)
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
		{"off", Sign(testStable(), sums), Off, false},
	} {
		err := checkSignature(sums, tc.sig, keys.of(tc.channel))
		if (err == nil) != tc.ok || (err != nil && !errors.Is(err, ErrSignature)) {
			t.Errorf("%s: %v", tc.name, err)
		}
	}
}
