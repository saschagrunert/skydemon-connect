package simbrief

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"strings"
)

// maxUser is longer than SimBrief's usernames and pilot IDs.
const maxUser = 64

// ErrBadUser is a line that is no SimBrief username or pilot ID.
var ErrBadUser = errors.New("not a SimBrief username or pilot ID: " +
	"one word of letters, digits, dots, dashes or underscores")

// User is a pilot's SimBrief username, or numeric pilot ID. It prints as
// "your SimBrief user", with any verb, so that a log never names it.
type User struct {
	value string
	// id: value is the pilot ID, else the username.
	id bool
}

// ParseUser is the user of a line: all digits a pilot ID, else a
// username.
func ParseUser(line string) (User, error) {
	s := strings.TrimSpace(line)
	if s == "" || len(s) > maxUser || strings.ContainsFunc(s, notInUser) {
		return User{}, ErrBadUser
	}

	return User{value: s, id: strings.Trim(s, "0123456789") == ""}, nil
}

// notInUser reports whether r can't be in a username: anything but
// ASCII letters, digits, dots, dashes and underscores.
func notInUser(r rune) bool {
	switch {
	case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9':
		return false
	}

	return r != '.' && r != '-' && r != '_'
}

// Key tells u from other users without naming it, for a file to note
// whose something is: a hash of it, the same for the same user.
func (u User) Key() string {
	kind := "user:"
	if u.id {
		kind = "id:"
	}

	sum := sha256.Sum256([]byte(kind + u.value))

	return hex.EncodeToString(sum[:8])
}

// Format writes "your SimBrief user".
func (User) Format(f fmt.State, _ rune) { _, _ = io.WriteString(f, "your SimBrief user") }
