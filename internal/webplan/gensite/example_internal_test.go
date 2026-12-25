package main

import (
	"encoding/json"
	"errors"
	"maps"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// The page draws example.json as it does planner.wasm's answers: the
// example's flight, with each question of it and its choices.
func TestExample(t *testing.T) {
	t.Parallel()

	_, folder := made(t)

	var got struct {
		Flight struct {
			Title     string   `json:"title"`
			Known     bool     `json:"known"`
			Questions []string `json:"questions"`
			Routes    []struct {
				ID string `json:"id"`
			} `json:"routes"`
		} `json:"flight"`
		Choices map[string][]struct {
			Name string `json:"name"`
		} `json:"choices"`
		Altitudes map[string][]struct{} `json:"altitudes"`
	}

	err := json.Unmarshal([]byte(read(t, filepath.Join(folder, exampleOf))), &got)
	if err != nil {
		t.Fatal(err)
	}

	if got.Flight.Title != "EDKB-EDFE" || !got.Flight.Known {
		t.Errorf("flight %q, known %t", got.Flight.Title, got.Flight.Known)
	}

	all := []string{"aircraft", "altitude", "power", "route"}
	if asked := slices.Sorted(slices.Values(got.Flight.Questions)); !slices.Equal(asked, all) {
		t.Errorf("questions %v, want %v", asked, all)
	}

	if answered := slices.Sorted(maps.Keys(got.Choices)); !slices.Equal(answered, all) {
		t.Errorf("choices of %v, want %v", answered, all)
	}

	for question, choices := range got.Choices {
		if len(choices) < 2 {
			t.Errorf("%s: %d choices", question, len(choices))
		}
	}

	if len(got.Flight.Routes) != 3 {
		t.Errorf("%d routes, want 3", len(got.Flight.Routes))
	}

	for _, route := range got.Flight.Routes {
		if altitudes := got.Altitudes[route.ID]; len(altitudes) < 2 {
			t.Errorf("route %s: %d altitudes", route.ID, len(altitudes))
		}
	}
}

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

func TestExampleErrors(t *testing.T) {
	t.Parallel()

	whole := files{}

	err := whole.addTree(root+"/internal/webplan/testdata/example", "example",
		func(string) bool { return true })
	if err != nil {
		t.Fatal(err)
	}

	for _, name := range append(exampleFiles(), "airports.txt") {
		without := maps.Clone(whole)
		delete(without, exampleDir+name)

		_, err = without.example("v1")
		if !errors.Is(err, errNoFile) {
			t.Errorf("without %s: %v", name, err)
		}

		damaged := maps.Clone(whole)
		damaged[exampleDir+name] = []byte("damaged")

		_, err = damaged.example("v1")
		if !errors.Is(err, errPlanner) {
			t.Errorf("with a damaged %s: %v", name, err)
		}
	}
}
