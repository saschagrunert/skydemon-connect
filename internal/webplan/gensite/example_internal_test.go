package main

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"errors"
	"maps"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/saschagrunert/skydemon-connect/internal/webplan"
)

// sample is example.json as web/page/example.js reads it.
type sample struct {
	Flight struct {
		ID        string            `json:"id"`
		Title     string            `json:"title"`
		Known     bool              `json:"known"`
		Planned   map[string]string `json:"planned"`
		Questions []string          `json:"questions"`
		Routes    []struct{}        `json:"routes"`
	} `json:"flight"`
	Rows    []map[string]any               `json:"rows"`
	Flown   []map[string]any               `json:"flown"`
	Choices map[string]map[string][][2]int `json:"choices"`
}

// choice is one of the choices as planner.wasm has it.
func (s *sample) choice(at [2]int) map[string]any {
	out := maps.Clone(s.Rows[at[0]])
	maps.Copy(out, s.Flown[at[1]])

	return out
}

// The page draws example.json as it does planner.wasm's answers: the
// example's flight, with each question of it and its choices.
func TestExample(t *testing.T) {
	t.Parallel()

	_, folder := made(t)
	file := read(t, filepath.Join(folder, exampleOf))

	var got sample

	err := json.Unmarshal([]byte(file), &got)
	if err != nil {
		t.Fatal(err)
	}

	if got.Flight.Title != "EDKB-EDFE" || !got.Flight.Known || len(got.Flight.Routes) != 3 {
		t.Errorf("flight %q, known %t, %d routes",
			got.Flight.Title, got.Flight.Known, len(got.Flight.Routes))
	}

	if !slices.Equal(got.Flight.Questions, questions()) {
		t.Errorf("questions %v, want %v", got.Flight.Questions, questions())
	}

	// A phone has to load it before the example is there.
	var packed bytes.Buffer

	w := gzip.NewWriter(&packed)
	_, err = w.Write([]byte(file))

	err = errors.Join(err, w.Close())
	if err != nil || packed.Len() > 42_000 {
		t.Errorf("%d bytes of gzip: %v", packed.Len(), err)
	}
}

// Whatever is picked in the example, the page has the figures planner.wasm
// answers: no pick leads to one that is missing.
func TestExampleChoices(t *testing.T) {
	t.Parallel()

	whole := files{}

	err := whole.addTree(root+"/internal/webplan/testdata/example", "example",
		func(string) bool { return true })
	if err != nil {
		t.Fatal(err)
	}

	file, err := whole.example("v1")
	if err != nil {
		t.Fatal(err)
	}

	var got sample

	err = json.Unmarshal(file, &got)
	if err != nil {
		t.Fatal(err)
	}

	planner := webplan.New("v1")

	_, err = whole.exampleFlight(planner)
	if err != nil {
		t.Fatal(err)
	}

	ids := map[string][]string{}

	for question, lists := range got.Choices {
		for _, list := range lists {
			for _, at := range list {
				id, _ := got.choice(at)["id"].(string)
				ids[question] = append(ids[question], id)
			}
		}

		slices.Sort(ids[question])

		ids[question] = slices.Compact(ids[question])
		if len(ids[question]) < 2 {
			t.Errorf("%s: only %v", question, ids[question])
		}
	}

	for _, question := range questions() {
		all := everyPick(ids, question)
		if len(got.Choices[question]) != len(all) {
			t.Errorf("%s: %d lists, want %d", question, len(got.Choices[question]), len(all))
		}

		for _, picks := range all {
			indexes := got.Choices[question][beside(question, picks)]

			list := make([]map[string]any, len(indexes))
			for i, at := range indexes {
				list[i] = got.choice(at)
			}

			// As the page asks for them: what is as planned isn't picked.
			maps.DeleteFunc(picks, func(other, id string) bool {
				return id == got.Flight.Planned[other]
			})

			var want struct {
				Choices []map[string]any `json:"choices"`
			}

			err = whole.call(planner, "choices", map[string]any{
				"flight": got.Flight.ID, "question": question, "picks": picks,
			}, "", &want)
			if err != nil {
				t.Fatal(err)
			}

			if !reflect.DeepEqual(list, want.Choices) {
				t.Errorf("%s with %v: %v, want %v", question, picks, list, want.Choices)
			}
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
