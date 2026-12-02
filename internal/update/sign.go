package update

import (
	"bytes"
	"crypto/ed25519"
	"encoding/base64"
	"errors"
	"fmt"
)

// SigName is the asset next to SHA256SUMS with its signature: the base64
// of the 64 bytes of an Ed25519 signature over SHA256SUMS exactly as
// published, on one line. CI makes it with a key kept in a GitHub
// environment, see docs/development.md.
const SigName = sumsName + ".sig"

// The app's public keys, the base64 of their 32 bytes: the stable one
// signs releases, the unstable one builds of main, each in a job of its
// own GitHub environment.
const (
	stableKey   = "viZcd4eS3k7oPPTOlmyqxG6ChlH4xUzGmtgUiGoF97Q="
	unstableKey = "5moIpWkeH1eVJ9dEd7B8KfoGOFDRUBXkyiizo2AuVN4="
)

var (
	// ErrSignature is a SHA256SUMS whose signature is there, but isn't
	// one of a key its channel takes, or isn't one at all: nothing in it
	// is trusted. A missing one is a release not complete yet.
	ErrSignature = errors.New("SHA256SUMS isn't signed by SkyDemonConnect's key")
	errKey       = errors.New("not an Ed25519 key")
)

// Keys are the public keys whose signature of SHA256SUMS the update
// takes: Stable's on either channel, Unstable's on the Unstable channel
// only.
type Keys struct {
	Stable, Unstable ed25519.PublicKey
}

// AppKeys are the app's own keys.
func AppKeys() Keys {
	return Keys{Stable: mustKey(stableKey), Unstable: mustKey(unstableKey)}
}

// ParseKey parses a public key as AppKeys has them: the base64 of its
// 32 bytes.
func ParseKey(s string) (ed25519.PublicKey, error) {
	b, err := base64.StdEncoding.DecodeString(s)
	if err != nil || len(b) != ed25519.PublicKeySize {
		return nil, fmt.Errorf("%w: %q", errKey, s)
	}

	return ed25519.PublicKey(b), nil
}

// mustKey is ParseKey of one of the keys above.
func mustKey(s string) ed25519.PublicKey {
	k, err := ParseKey(s)
	if err != nil {
		panic(err)
	}

	return k
}

// of are the keys that channel takes.
func (k Keys) of(channel Channel) []ed25519.PublicKey {
	switch channel {
	case Releases:
		return []ed25519.PublicKey{k.Stable}
	case Unstable:
		return []ed25519.PublicKey{k.Stable, k.Unstable}
	case Off:
	}

	return nil
}

// Sign is the content of SigName for sums, signed with key: the base64
// of the signature, and a newline.
func Sign(key ed25519.PrivateKey, sums []byte) []byte {
	sig := base64.StdEncoding.EncodeToString(ed25519.Sign(key, sums))

	return []byte(sig + "\n")
}

// checkSignature checks sig, the content of SigName, against sums, the
// SHA256SUMS it signs, and keys: one of them must have signed it.
func checkSignature(sums, sig []byte, keys []ed25519.PublicKey) error {
	b, err := base64.StdEncoding.DecodeString(string(bytes.TrimSpace(sig)))
	if err != nil || len(b) != ed25519.SignatureSize {
		return fmt.Errorf("%w: %s isn't a signature", ErrSignature, SigName)
	}

	for _, k := range keys {
		if len(k) == ed25519.PublicKeySize && ed25519.Verify(k, sums, b) {
			return nil
		}
	}

	return fmt.Errorf("%w: %s doesn't match", ErrSignature, SigName)
}
