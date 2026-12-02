// Command signsums signs a release's SHA256SUMS for the app's updates,
// see package update, in CI's job that holds the key:
//
//	UPDATE_SIGNING_KEY=<key> signsums <releases|unstable> <version> <SHA256SUMS>
//
// The key is the base64 of the 32-byte Ed25519 seed, and must be the
// channel's, whose public half the app has: the stable key for a
// release, the unstable one for a build of main. It signs only a
// SHA256SUMS of the zip of version, SkyDemonConnect-<version>.zip, and
// writes the signature, update.SigName, beside it. The key is never
// printed, nor is anything of it but its public half.
package main

import (
	"crypto/ed25519"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/update"
)

const (
	// keyEnv holds the key.
	keyEnv = "UPDATE_SIGNING_KEY"
	// args is the program's name, the channel, the version and the file.
	args      = 4
	exitUsage = 2
	// maxSums bounds SHA256SUMS, as the app does.
	maxSums  = 64 << 10
	usageMsg = "usage: " + keyEnv + "=<key> signsums <releases|unstable> <version> <SHA256SUMS>"
)

var (
	errNoKey   = errors.New(keyEnv + " is empty: the job's environment lacks the secret")
	errKey     = errors.New(keyEnv + " isn't the base64 of a 32-byte Ed25519 seed")
	errWrong   = errors.New(keyEnv + " isn't the channel's key")
	errSums    = errors.New("SHA256SUMS isn't of the version's zip alone")
	errChannel = errors.New("the channel is releases or unstable")
)

func main() {
	if len(os.Args) != args {
		_, _ = fmt.Fprintln(os.Stderr, usageMsg)

		os.Exit(exitUsage)
	}

	err := run(os.Args[1:], os.Getenv, update.AppKeys(), os.Stdout)
	if err != nil {
		_, _ = fmt.Fprintln(os.Stderr, "signsums:", err)

		os.Exit(1)
	}
}

// run signs the SHA256SUMS of args, of the channel and version args
// name, with the key getenv gives, which must be the one of keys for
// the channel, and tells out what it signed.
func run(args []string, getenv func(string) string, keys update.Keys, out io.Writer) error {
	channel, version, path := args[0], args[1], args[2]

	want := map[string]ed25519.PublicKey{"releases": keys.Stable, "unstable": keys.Unstable}[channel]
	if want == nil {
		return fmt.Errorf("%w: %q", errChannel, channel)
	}

	key, err := privateKey(getenv(keyEnv))
	if err != nil {
		return err
	}

	pub, ok := key.Public().(ed25519.PublicKey)
	if !ok || !pub.Equal(want) {
		return fmt.Errorf("%w, %s: its public key isn't %s", errWrong, channel,
			base64.StdEncoding.EncodeToString(want))
	}

	sums, err := readSums(path, version)
	if err != nil {
		return err
	}

	sigPath := filepath.Join(filepath.Dir(path), update.SigName)

	err = fileio.Write(sigPath, update.Sign(key, sums))
	if err != nil {
		return err
	}

	_, err = fmt.Fprintf(out, "signsums: %s of %s signed with the %s key %s: %s\n", path, version,
		channel, base64.StdEncoding.EncodeToString(pub), sigPath)
	if err != nil {
		return fmt.Errorf("output: %w", err)
	}

	return nil
}

// privateKey is the key of s, the base64 of its seed.
func privateKey(s string) (ed25519.PrivateKey, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return nil, errNoKey
	}

	seed, err := base64.StdEncoding.DecodeString(s)
	if err != nil || len(seed) != ed25519.SeedSize {
		// Not the error's text, which may quote the key.
		return nil, errKey
	}

	return ed25519.NewKeyFromSeed(seed), nil
}

// readSums reads the SHA256SUMS at path, which must list the zip of
// version and nothing else, as sha256sum writes it.
func readSums(path, version string) ([]byte, error) {
	_, err := update.ParseVersion(version)
	if err != nil {
		return nil, err
	}

	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}

	defer func() { _ = f.Close() }()

	sums, err := fileio.ReadAtMost(f, maxSums)
	if err != nil {
		return nil, err
	}

	line := regexp.MustCompile(`^[0-9a-f]{64}  SkyDemonConnect-` + regexp.QuoteMeta(version) +
		`\.zip\n$`)
	if !line.Match(sums) {
		return nil, fmt.Errorf("%w %s: %q", errSums, version, sums)
	}

	return sums, nil
}
