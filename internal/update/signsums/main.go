// Command signsums signs a release's SHA256SUMS for the app's updates,
// see package update, in CI's job that holds the key:
//
//	UPDATE_SIGNING_KEY=<key> signsums <releases|unstable> <version> <SHA256SUMS>
//
// The key is the base64 of the 32-byte Ed25519 seed, and must be one of
// the channel's, whose public halves the app has: the stable key or its
// next for a release, the unstable key or its next for a build of main.
// The version must be of the channel's kind: a release's or a
// pre-release's for releases, a build's, as git describe names it, for
// unstable. It signs only a SHA256SUMS of the zip of version,
// SkyDemonConnect-<version>.zip, and writes the signature,
// update.SigName, beside it. The key is never printed, nor is anything
// of it but its public half.
//
// A new key, e.g. for a rotation, is made with
//
//	signsums -generate <file>
//
// which writes its seed, base64, to file, a new one, and prints its
// public half, for internal/update/sign.go; never the seed. On Linux and
// macOS only its owner may read the file; on Windows it gets the
// folder's permissions, so name one in a folder only you can read.
package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/update"
)

const (
	// keyEnv holds the key.
	keyEnv = "UPDATE_SIGNING_KEY"
	// signArgs are the channel, the version and the file; generateArgs
	// generateFlag and the file.
	signArgs     = 3
	generateArgs = 2
	generateFlag = "-generate"
	exitUsage    = 2
	// maxSums bounds SHA256SUMS, as the app does.
	maxSums = 64 << 10
	// seedMode is the seed file's permission: its owner's alone.
	seedMode = 0o600
	usageMsg = "usage: " + keyEnv + "=<key> signsums <releases|unstable> <version> " +
		"<SHA256SUMS>\n       signsums " + generateFlag + " <file>"
)

var (
	errUsage   = errors.New("wrong arguments")
	errNoKey   = errors.New(keyEnv + " is empty: the job's environment lacks the secret")
	errKey     = errors.New(keyEnv + " isn't the base64 of a 32-byte Ed25519 seed")
	errWrong   = errors.New(keyEnv + " isn't one of the channel's keys")
	errSums    = errors.New("SHA256SUMS isn't of the version's zip alone")
	errChannel = errors.New("the channel is releases or unstable")
	errKind    = errors.New("the version isn't the channel's: a build's for unstable, " +
		"a release's or a pre-release's for releases")
)

func main() {
	err := run(os.Args[1:], os.Getenv, update.AppKeys(), os.Stdout)

	switch {
	case errors.Is(err, errUsage):
		_, _ = fmt.Fprintln(os.Stderr, usageMsg)

		os.Exit(exitUsage)
	case err != nil:
		_, _ = fmt.Fprintln(os.Stderr, "signsums:", err)

		os.Exit(1)
	}
}

// run signs the SHA256SUMS of args, of the channel and version args
// name, with the key getenv gives, which must be one of keys for the
// channel, and tells out what it signed; or, with generateFlag, makes a
// new key.
func run(args []string, getenv func(string) string, keys update.Keys, out io.Writer) error {
	switch {
	case len(args) == generateArgs && args[0] == generateFlag:
		return generate(args[1], rand.Reader, out)
	case len(args) != signArgs:
		return errUsage
	}

	name, version, path := args[0], args[1], args[2]

	channel, ok := map[string]update.Channel{"releases": update.Releases, "unstable": update.Unstable}[name]
	if !ok {
		return fmt.Errorf("%w: %q", errChannel, name)
	}

	key, pub, err := channelKey(getenv(keyEnv), keys.Signers(channel), name)
	if err != nil {
		return err
	}

	sums, err := readSums(path, version, channel)
	if err != nil {
		return err
	}

	sigPath := filepath.Join(filepath.Dir(path), update.SigName)

	err = fileio.Write(sigPath, update.Sign(key, sums))
	if err != nil {
		return err
	}

	_, err = fmt.Fprintf(out, "signsums: %s of %s signed with the %s key %s: %s\n", path, version,
		name, base64.StdEncoding.EncodeToString(pub), sigPath)
	if err != nil {
		return fmt.Errorf("output: %w", err)
	}

	return nil
}

// channelKey is the key of s, the base64 of its seed, which must be one
// of want, the keys of the channel name, and its public half.
func channelKey(
	s string,
	want []ed25519.PublicKey,
	name string,
) (ed25519.PrivateKey, ed25519.PublicKey, error) {
	key, err := privateKey(s)
	if err != nil {
		return nil, nil, err
	}

	pub, ok := key.Public().(ed25519.PublicKey)
	if !ok || !slices.ContainsFunc(want, func(k ed25519.PublicKey) bool { return pub.Equal(k) }) {
		return nil, nil, fmt.Errorf(
			"%w, %s: its public keys are %s",
			errWrong,
			name,
			keysText(want),
		)
	}

	return key, pub, nil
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

// keysText is keys, base64, with commas.
func keysText(keys []ed25519.PublicKey) string {
	texts := make([]string, 0, len(keys))
	for _, k := range keys {
		texts = append(texts, base64.StdEncoding.EncodeToString(k))
	}

	return strings.Join(texts, ", ")
}

// generate makes a new key of random, writes its seed, base64, to path,
// a new file of seedMode, which Windows ignores, and tells out its public
// half. A file at path already is kept, and an error.
func generate(path string, random io.Reader, out io.Writer) error {
	pub, key, err := ed25519.GenerateKey(random)
	if err != nil {
		return fmt.Errorf("generate: %w", err)
	}

	//nolint:forbidigo // a new file, written only
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, seedMode)
	if err != nil {
		return err
	}

	_, err = f.WriteString(base64.StdEncoding.EncodeToString(key.Seed()) + "\n")
	if err == nil {
		err = f.Sync()
	}

	err = errors.Join(err, f.Close())
	if err != nil {
		_ = os.Remove(path)

		return err
	}

	_, err = fmt.Fprintf(out, "signsums: the seed of a new key is in %s, to keep offline; its "+
		"public key: %s\n", path, base64.StdEncoding.EncodeToString(pub))
	if err != nil {
		return fmt.Errorf("output: %w", err)
	}

	return nil
}

// readSums reads the SHA256SUMS at path, which must list the zip of
// version, of channel's kind, and nothing else, as sha256sum writes it.
// Only CI's tag patterns would hold the kind otherwise: a release's
// version signed for unstable would keep that channel at it for good, as
// no build after it would be newer.
func readSums(path, version string, channel update.Channel) ([]byte, error) {
	v, err := update.ParseVersion(version)
	if err != nil {
		return nil, err
	}

	if v.Build() != (channel == update.Unstable) {
		return nil, fmt.Errorf("%s %s: %w", channel, version, errKind)
	}

	f, err := fileio.Open(path)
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
