package main

import (
	"errors"
	"strings"
	"testing"
)

// The day's airports are the ones no test of the page has: a list the page
// can't read isn't published.
func TestReadable(t *testing.T) {
	t.Parallel()

	list := read(t, root+"/internal/webplan/testdata/example/airports.txt")
	first, rest, _ := strings.Cut(list, "\n")

	for _, tc := range []struct {
		name, list string
		want       error
	}{
		{"as it is", list, nil},
		{"a page of an error", "<html>", errPlanner},
		{"out of order", first + "\nA\tEDKB\tBonn-Hangelar\t50.769\t7.164\t197\n" + rest, errPlanner},
	} {
		err := files{airports: []byte(tc.list)}.readable("v1")
		if !errors.Is(err, tc.want) {
			t.Errorf("%s: %v, want %v", tc.name, err, tc.want)
		}
	}

	err := files{}.readable("v1")
	if !errors.Is(err, errNoFile) {
		t.Errorf("no list: %v", err)
	}
}
