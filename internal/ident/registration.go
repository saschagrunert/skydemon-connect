package ident

import "strings"

// Registration is r in capitals, of ASCII letters, digits and dashes
// only, without dashes at either end: "" for one of none.
func Registration(r string) string {
	out := strings.Map(func(c rune) rune {
		switch {
		case c >= 'a' && c <= 'z':
			return c - 'a' + 'A'
		case c >= 'A' && c <= 'Z', c >= '0' && c <= '9', c == '-':
			return c
		}

		return -1
	}, r)

	return strings.Trim(out, "-")
}

// PlainRegistration is r of letters and digits only, in capitals, see
// Code, by which registrations are matched: D-EXXX, D EXXX and dexxx are
// the same.
func PlainRegistration(r string) string { return Code(r, len(r)) }

// Code is s in capitals, of ASCII letters and digits only, at most n of
// them, e.g. an ICAO code, safe in a file name and in a log.
func Code(s string, n int) string {
	out := strings.Map(func(c rune) rune {
		switch {
		case c >= 'a' && c <= 'z':
			return c - 'a' + 'A'
		case c >= 'A' && c <= 'Z', c >= '0' && c <= '9':
			return c
		}

		return -1
	}, s)

	return out[:min(len(out), n)]
}

// HexCode is h as a Mode S address in capitals, "" for anything but six
// hex digits, also SkyDemon's 000000 for none.
func HexCode(h string) string {
	h = strings.ToUpper(strings.TrimSpace(h))
	if len(h) != hexLen || strings.Trim(h, "0123456789ABCDEF") != "" || h == "000000" {
		return ""
	}

	return h
}

// hexLen is a Mode S address's length in hex digits.
const hexLen = 6
