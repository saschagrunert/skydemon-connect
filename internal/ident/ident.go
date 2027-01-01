// Package ident makes names and idents of points alike, whoever named
// them: names on one line, of at most 40 characters, and idents for the
// avionics, of 1 to 5 of A-Z and 0-9, made from the names where there is
// no official code. openAIP's names and GeoNames' towns get them, and
// genplaces runs them for each place it bundles. Registrations and Mode S
// addresses are cleaned here too, for SimBrief's airframes, the aircraft
// profiles and the forms, see Registration and HexCode.
package ident

import (
	"regexp"
	"slices"
	"strings"
	"unicode"

	"github.com/saschagrunert/skydemon-connect/internal/prose"
)

const (
	// maxIdent is the avionics' longest ident.
	maxIdent = 5
	// MaxName is the longest name kept, e.g. for the EFB's column.
	MaxName = 40
)

// Clean is a name on one line, without control characters, of at most
// MaxName characters.
func Clean(s string) string { return prose.OneLine(s, MaxName) }

// Of is the ident made from a name, Clean, "" for none: what is in
// brackets is left out, letters are folded to A-Z, e.g. Ä to A, spelled
// letters shortened in a name of nothing else but numbers, e.g.
// "NOVEMBER 1" to N1 but "Victor Harbor" to VICTO, and the rest cut to 5
// characters, keeping a number of up to 3 characters at the end, e.g.
// "AUTOBAHN 3" to AUTO3 and "AUTOBAHN 2A" to AUT2A. The number may be
// written to the word, e.g. "NOVEMBER1" is N1, too.
func Of(name string) string { return identOf(Clean(name), true) }

// Spelled is the ident of a name of spelled letters alone, and a number after
// them, if any, e.g. "N1" of "NOVEMBER 1 (EDXY)", not ok for any other name:
// "ECHO 1/2" isn't E12.
func Spelled(name string) (string, bool) {
	words := wordsOf(Clean(name))

	letters := slices.IndexFunc(words, func(w string) bool { return !isPhonetic(w) })
	if letters < 0 {
		letters = len(words)
	}

	behind := words[letters:]
	if letters == 0 || len(behind) > 1 || len(behind) == 1 && !isNumber(behind[0]) ||
		DropsLetter(name) {
		return "", false
	}

	return strings.Join(short(words), ""), true
}

// OfPlace is Of for the name of a place, e.g. a town: without spelled
// letters, as a town isn't one, e.g. Lima is LIMA and Québec QUEBE, not
// L and Q.
func OfPlace(name string) string { return identOf(Clean(name), false) }

// DropsLetter reports whether Of leaves out a letter of name, outside
// brackets: one that folds to none of A-Z, e.g. Ɣ, or one of another
// script, e.g. Cyrillic.
func DropsLetter(name string) bool {
	return strings.ContainsFunc(fold(strings.ToUpper(dropBrackets(Clean(name)))),
		func(r rune) bool { return unicode.IsLetter(r) && !isIdentRune(r) })
}

// Plain is name, Clean, in capitals A-Z, digits and slashes, its words
// apart by single spaces, of at most n characters, for avionics that
// take no other, e.g. the GTN's comments: letters are folded as Of folds
// them, every other character parts words, and a word of slashes only is
// left out, e.g. "Mühlwiese (EDXY)" is "MUHLWIESE EDXY", and "Mike 1
// (LOWI/ARR)" "MIKE 1 LOWI/ARR".
func Plain(name string, n int) string {
	words := strings.FieldsFunc(fold(strings.ToUpper(Clean(name))),
		func(r rune) bool { return !isIdentRune(r) && r != '/' })
	words = slices.DeleteFunc(words, func(w string) bool { return strings.Trim(w, "/") == "" })

	return prose.OneLine(strings.Join(words, " "), n)
}

// Valid reports whether s can be an ident in the avionics, e.g. an
// airport's ICAO code: 1 to 5 of A-Z and 0-9.
func Valid(s string) bool { return ValidUpTo(s, maxIdent) }

// ValidUpTo reports whether s is 1 to n of A-Z and 0-9: Valid's check,
// for other codes too, e.g. the sim's airports', which are longer.
func ValidUpTo(s string, n int) bool {
	return s != "" && len(s) <= n && strings.IndexFunc(s, func(r rune) bool {
		return !isIdentRune(r)
	}) < 0
}

func isIdentRune(r rune) bool { return r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' }

var vfrRE = regexp.MustCompile(`^VP\d{3}$`)

// VFR reports whether id is one the sim and SimBrief number a reporting
// point for VFR by, e.g. VP205 for a NOVEMBER 2, as its charts call it.
func VFR(id string) bool { return vfrRE.MatchString(id) }

// phonetic is the ICAO spelling alphabet, with the spellings in use: each
// word stands for its first letter.
const phonetic = "ALFA ALPHA BRAVO CHARLIE DELTA ECHO FOXTROT GOLF HOTEL INDIA JULIET " +
	"JULIETT KILO LIMA MIKE NOVEMBER OSCAR PAPA QUEBEC ROMEO SIERRA TANGO UNIFORM " +
	"VICTOR WHISKEY WHISKY XRAY YANKEE ZULU"

// maxDigits is how many digits at a name's end an ident keeps.
const maxDigits = 3

// identOf is Of of a name that is clean already, with spelled letters
// shortened where spell is set, else OfPlace.
func identOf(name string, spell bool) string {
	words := wordsOf(name)

	// Only a name of spelled letters and numbers is spelled, e.g.
	// NOVEMBER 1 or ECHO 2A: Victor Harbor is a town.
	if spell && !slices.ContainsFunc(words, func(w string) bool { return !isSpelled(w) }) {
		words = short(words)
	}

	id := strings.Join(words, "")
	if len(id) <= maxIdent {
		return id
	}

	// A number at the end is kept, as the spelled names keep it, e.g. 3 or
	// 2A: AUTOBAHN 2A is AUT2A, as AUTOBAHN 3 is AUTO3.
	last := words[len(words)-1]
	if len(words) > 1 && len(last) <= maxDigits && isNumber(last) {
		return id[:maxIdent-len(last)] + last
	}

	return id[:maxIdent]
}

// wordsOf are the words of a name that is clean already, of an ident's runes,
// with each number apart.
func wordsOf(name string) []string {
	s := fold(strings.ToUpper(dropBrackets(name)))
	s = strings.ReplaceAll(s, "X-RAY", "XRAY")

	return apart(strings.FieldsFunc(s, func(r rune) bool { return !isIdentRune(r) }))
}

// isSpelled reports whether w is a word of phonetic's or a number.
func isSpelled(w string) bool { return isPhonetic(w) || isNumber(w) }

// isPhonetic reports whether w is a word of phonetic's.
func isPhonetic(w string) bool { return slices.Contains(strings.Fields(phonetic), w) }

// short is words with each of phonetic's by its letter.
func short(words []string) []string {
	out := slices.Clone(words)

	for i, w := range out {
		if isPhonetic(w) {
			out[i] = w[:1]
		}
	}

	return out
}

// apart is words with each number, see isNumber, apart from the letters it
// is written to, e.g. NOVEMBER 1 for NOVEMBER1. One letter keeps it, e.g. a
// road's, A2.
func apart(words []string) []string {
	var all []string

	for _, w := range words {
		i := strings.IndexAny(w, "0123456789")
		if i > 1 && len(w)-i <= maxDigits+1 && isNumber(w[i:]) {
			all = append(all, w[:i], w[i:])
		} else {
			all = append(all, w)
		}
	}

	return all
}

// isNumber reports whether w, a word of an ident's runes, is a number,
// e.g. 12, or a short one with a letter after it, e.g. 2A.
func isNumber(w string) bool {
	const digits = "0123456789"

	if strings.Trim(w, digits) == "" {
		return true
	}

	n := len(w) - 1

	return n >= 1 && n <= maxDigits && w[n] >= 'A' && w[n] <= 'Z' &&
		strings.Trim(w[:n], digits) == ""
}

// dropBrackets is s without what is in round brackets.
func dropBrackets(s string) string {
	var b strings.Builder

	depth := 0

	for _, r := range s {
		switch {
		case r == '(':
			depth++
		case r == ')' && depth > 0:
			depth--
		case depth == 0:
			b.WriteRune(r)
		}
	}

	return b.String()
}

// fold replaces the capital letters of Latin alphabets with A-Z, see
// folds.
func fold(s string) string { return folder.Replace(s) }

// folder is fold's: made once, as fold runs for each place of a GeoNames
// dump, also of a large country.
//
//nolint:gochecknoglobals // made once, read only
var folder = newFolder()

// folds are the capital letters of Latin alphabets, those of U+00C0 to
// U+024F and U+1E00 to U+1EFF, e.g. Vietnamese's and the dots and lines
// below of transliterations, by what of A-Z they fold to. fold runs
// after strings.ToUpper, which leaves a letter without a capital as it
// is, e.g. ß: such are here as they are. Letters that are none of A-Z,
// e.g. Ʒ (ezh), aren't folded, and an ident leaves them out;
// TestFoldLatin lists them.
func folds() []struct{ to, from string } {
	return []struct{ to, from string }{
		// Ə, Azerbaijani's schwa, as in English names, e.g. Ganja.
		{"A", "ÀÁÂÃÄÅĀĂĄǍǞǠǺȀȂȦȺƏḀẚẠẢẤẦẨẪẬẮẰẲẴẶ"},
		{"AE", "ÆǢǼ"},
		{"B", "ƁƂɃḂḄḆ"},
		{"C", "ÇĆĈĊČƇȻḈ"},
		{"D", "ĎĐÐƉƊƋȡḊḌḎḐḒ"},
		{"DZ", "ǄǱ"},
		{"E", "ÈÉÊËĒĔĖĘĚƎƐȄȆȨɆḔḖḘḚḜẸẺẼẾỀỂỄỆ"},
		{"F", "ƑḞ"},
		{"G", "ĜĞĠĢƓǤǦǴḠ"},
		{"H", "ĤĦȞḢḤḦḨḪẖ"},
		{"I", "ÌÍÎÏĨĪĬĮİƖƗǏȈȊḬḮỈỊ"},
		{"IJ", "Ĳ"},
		{"J", "ĴǰȷɈ"},
		{"K", "ĶƘǨḰḲḴ"},
		{"L", "ĹĻĽĿŁȴȽḶḸḺḼ"},
		{"LJ", "Ǉ"},
		{"LL", "Ỻ"},
		{"M", "ḾṀṂ"},
		{"N", "ÑŃŅŇŉŊƝǸȠȵṄṆṈṊ"},
		{"NJ", "Ǌ"},
		{"O", "ÒÓÔÕÖØŌŎŐƆƟƠǑǪǬǾȌȎȪȬȮȰṌṎṐṒỌỎỐỒỔỖỘỚỜỞỠỢ"},
		{"OE", "Œ"},
		{"OU", "Ȣ"},
		{"P", "ƤṔṖ"},
		{"Q", "Ɋ"},
		{"R", "ŔŖŘƦȐȒɌṘṚṜṞ"},
		{"S", "ŚŜŞŠȘⱾṠṢṤṦṨẜẝ"},
		{"SS", "ßẞ"},
		{"T", "ŢŤŦƫƬƮȚȶȾṪṬṮṰẗ"},
		{"TH", "Þ"},
		{"U", "ÙÚÛÜŨŪŬŮŰŲƯǓǕǗǙǛȔȖɄṲṴṶṸṺỤỦỨỪỬỮỰ"},
		{"V", "ƲṼṾỼ"},
		{"W", "ŴẀẂẄẆẈẘ"},
		{"X", "ẊẌ"},
		{"Y", "ÝŶŸƳȲɎẎẙỲỴỶỸỾ"},
		{"Z", "ŹŻŽƵȤⱿẐẒẔ"},
	}
}

// newFolder is a replacer of each letter of folds with what it folds to.
func newFolder() *strings.Replacer {
	var pairs []string

	for _, f := range folds() {
		for _, r := range f.from {
			pairs = append(pairs, string(r), f.to)
		}
	}

	return strings.NewReplacer(pairs...)
}
