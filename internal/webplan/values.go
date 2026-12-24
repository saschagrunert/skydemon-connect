package webplan

import "strings"

// numberIn is a number with its unit.
func numberIn(n float64, unit string) Value { return Value{Number: &n, Unit: unit, Text: ""} }

// wholeOf is v to the nearest whole number, none for one that isn't known,
// 0.
func wholeOf(v float64, unit string) []Value {
	if whole(v) <= 0 {
		return nil
	}

	return []Value{numberIn(float64(whole(v)), unit)}
}

// textValue is a text, none for "".
func textValue(s string) []Value {
	if s = strings.TrimSpace(s); s == "" {
		return nil
	}

	return []Value{{Number: nil, Unit: UnitText, Text: s}}
}
