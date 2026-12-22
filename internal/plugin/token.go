package plugin

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/fileio"
)

// tokenRE is a token as Token makes them.
var tokenRE = regexp.MustCompile(`^[0-9a-f]{32}$`)

// Token is the token to install with the package, see tokenPlaceholder,
// and the package it was kept from, "" for a new one: the token
// SkyDemonConnect's package holds already in the Community folder named
// by the UserCfg.opt in each of userDirs, the first found, so that it
// stays the same across starts and updates, else a new one, at random.
// The Community folder is in the user's profile, unless MSFS was told to
// keep its packages elsewhere: other Windows users can't read it there.
// copied is the file that keeps a copy of the token, see TokenCopyName,
// "" for none: Token writes the token it returns there, unless it made a
// new one for a package it couldn't read, which no plugin holds until
// Upkeep installs it and copies it then: the plugin MSFS runs now holds
// the old one, and a copy of the new one would hide that at the next
// start.
//
// A package of ours, or one that may be, that can't be read is read again
// a few times, wait apart, e.g. TokenWait: should none hold a token then,
// err says why, with the token copied keeps, and copied as from, so that
// a package held for longer, e.g. by a virus scanner, doesn't make a new
// token, which a plugin MSFS runs now, with the old one, would refuse;
// without a copy, with a new token.
//
// owners, unless nil, of a copy run as administrator, keep it from
// looking in a Community folder behind a link others may have put
// there, see installAs: that one counts as one that can't be read, at
// once, whose token copied keeps.
func Token(
	userDirs []string,
	copied string,
	wait time.Duration,
	owners *Owners,
) (string, string, error) {
	return tokenOf(userDirs, copied, tokenTries, wait, owners)
}

// TokenCopyName is the name of the file in SkyDemonConnect's own folder
// that keeps a copy of the token, see Token: programs that can read the
// package can read it there too.
const TokenCopyName = "plugin-token.txt" //nolint:gosec // a file's name, no credential

// tokenTries is how often Token reads the packages at most, TokenWait
// apart: a package may be held for a moment, e.g. by a virus scanner.
const (
	tokenTries = 3
	TokenWait  = 500 * time.Millisecond
)

// tokenOf is Token, reading the packages tries times at most, waiting
// wait in between.
func tokenOf(
	userDirs []string,
	copied string,
	tries int,
	wait time.Duration,
	owners *Owners,
) (string, string, error) {
	token, from, err := packagesToken(userDirs, tries, wait, owners)

	switch {
	case err == nil && token == "":
		token = newToken()
	case err != nil:
		err = fmt.Errorf("MSFS plugin's token: %w", err)

		token = copiedToken(copied)
		if token != "" {
			return token, copied, err
		}

		token = newToken()
	}

	if err == nil {
		keepCopy(copied, token)
	}

	return token, from, err
}

// packagesToken is keptToken, read tries times at most, wait apart, while
// packages that may hold a token can't be read; not again for one behind
// a link it doesn't look through, which stays so.
func packagesToken(
	userDirs []string,
	tries int,
	wait time.Duration,
	owners *Owners,
) (string, string, error) {
	var err error

	for try := range tries {
		if try > 0 {
			time.Sleep(wait)
		}

		var token, from string

		token, from, err = keptToken(userDirs, owners)

		switch {
		case token != "" || err == nil:
			return token, from, nil
		case errors.Is(err, ErrExposedLink):
			return "", "", err
		}
	}

	return "", "", err
}

// maxCopy is more than the copy of a token holds.
const maxCopy = 256

// copiedToken is the token the file copied keeps, "" for none: no file,
// one that can't be read, or one that holds no token.
func copiedToken(copied string) string {
	if copied == "" {
		return ""
	}

	b, err := fileio.ReadFileAtMost(copied, maxCopy)
	token := strings.TrimSpace(string(b))

	if err != nil || !tokenRE.MatchString(token) {
		return ""
	}

	return token
}

// keepCopy writes token to the file copied, unless it keeps it already or
// is "". A copy that can't be written only leaves Token without it.
func keepCopy(copied, token string) {
	if copied == "" || copiedToken(copied) == token {
		return
	}

	_ = fileio.WriteMkdir(copied, []byte(token+"\n"))
}

// keptToken is the token of the first package of ours of userDirs that
// holds one, and that package's folder, "" for none, and should none hold
// one, why packages that may hold one couldn't be read.
func keptToken(userDirs []string, owners *Owners) (string, string, error) {
	var errs []error

	for _, dir := range userDirs {
		token, target, err := tokenIn(dir, owners)

		switch {
		case token != "":
			return token, target, nil
		case err != nil:
			errs = append(errs, err)
		}
	}

	return "", "", errors.Join(errs...)
}

// tokenIn is the token of SkyDemonConnect's package in the Community
// folder that the UserCfg.opt in dir names, "" for none, with the
// package's folder, or why it couldn't be read: see ourPackage and
// stampedToken.
func tokenIn(dir string, owners *Owners) (string, string, error) {
	target, err := ourPackage(dir, owners)
	if target == "" || err != nil {
		return "", "", err
	}

	token, err := stampedToken(target)
	if token == "" || err != nil {
		return "", "", err
	}

	return token, target, nil
}

// ourPackage is the folder of SkyDemonConnect's package in the Community
// folder that the UserCfg.opt in dir names, "" for none: not there, a
// link or another's; or why it couldn't be told, also ErrExposedLink for
// a Community folder that owners, unless nil, keep it from looking in,
// see installing.blind.
func ourPackage(dir string, owners *Owners) (string, error) {
	community, err := knownCommunity(dir)
	if community == "" || err != nil {
		return "", err
	}

	if owners != nil && (installing{community: community, owners: owners, held: nil}).blind() {
		return "", fmt.Errorf("community folder %s %w", community, ErrExposedLink)
	}

	target := filepath.Join(community, Name)

	info, err := os.Lstat(target)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return "", nil
	case err != nil:
		return "", fmt.Errorf("package: %w", err)
	case !info.IsDir():
		return "", nil
	}

	ours, err := isOurs(target)
	if !ours || err != nil {
		return "", err
	}

	return target, nil
}

// InstalledSince reports whether SkyDemonConnect's package in a Community
// folder of userDirs, MSFS's user folders, was written after since, as its
// manifest tells: an MSFS that started then loads it only at its next
// start. With owners as for Token, one it doesn't look at counts as not.
func InstalledSince(userDirs []string, owners *Owners, since time.Time) bool {
	return slices.ContainsFunc(userDirs, func(dir string) bool {
		target, err := ourPackage(dir, owners)
		if target == "" || err != nil {
			return false
		}

		info, err := os.Lstat(filepath.Join(target, manifestName))

		return err == nil && info.ModTime().After(since)
	})
}

// isOurs reports whether the package in target is SkyDemonConnect's, by
// its manifest, else, without one or with one that isn't JSON, by its
// plugin list, as installAs tells; or why its manifest couldn't be read.
func isOurs(target string) (bool, error) {
	man, err := readManifest(target)
	if err == nil {
		return man.Creator == creator, nil
	}

	_, unread := errors.AsType[*fs.PathError](err)
	if unread && !errors.Is(err, fs.ErrNotExist) {
		return false, fmt.Errorf("%s: %w", target, err)
	}

	return hasPlugins(target), nil
}

// knownCommunity is communityFolder, "" without UserCfg.opt or a packages
// folder it names, which installAs tells of.
func knownCommunity(dir string) (string, error) {
	community, err := communityFolder(dir)
	if noCommunity(err) {
		return "", nil
	}

	return community, err
}

// stampedToken is the token the stamp of the package in target says, ""
// for none: of an older SkyDemonConnect, without a token or a stamp, or
// one that isn't one; or why the stamp couldn't be read.
func stampedToken(target string) (string, error) {
	file := filepath.Join(target, stampName)

	b, err := readIn(target, stampName, maxSmallFile)

	switch {
	case errors.Is(err, fs.ErrNotExist):
		return "", nil
	case err != nil:
		return "", fmt.Errorf("stamp: %w", err)
	}

	var st stamp

	err = json.Unmarshal(b, &st)
	if err != nil {
		return "", fmt.Errorf("%s: %w", file, err)
	}

	if !tokenRE.MatchString(st.Token) {
		return "", nil
	}

	return st.Token, nil
}

// newToken is a new token, of 16 random bytes in hex.
func newToken() string {
	b := make([]byte, tokenBytes)
	_, _ = rand.Read(b) // never fails

	return hex.EncodeToString(b)
}

const tokenBytes = 16

// withToken is content with token in place of tokenPlaceholder, content
// itself for "" or another than Token makes.
func withToken(content map[string][]byte, token string) map[string][]byte {
	if !tokenRE.MatchString(token) {
		return content
	}

	out := make(map[string][]byte, len(content))
	for name, b := range content {
		out[name] = bytes.ReplaceAll(b, []byte(tokenPlaceholder), []byte(token))
	}

	return out
}
