package main

import (
	"bytes"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"

	"github.com/saschagrunert/skydemon-connect/internal/webplan"
)

const (
	// exampleDir is where the page has the example's files, and exampleOf
	// what this makes of them.
	exampleDir = "example/"
	exampleOf  = "example.json"
	// airports are the names of a route's airfields and radio aids: the
	// page's own, and, in exampleDir, the example's.
	airports = "airports.txt"
)

var errPlanner = errors.New("the planner refuses it")

// exampleFiles are those the page opens for its example, in this order.
// Of the first one is the flight it shows.
func exampleFiles() []string {
	return []string{
		"EDKB-EDFE.flightplan",
		"EDKB-EDFE Rhine.flightplan",
		"EDKB-EDFE north.flightplan",
		"EDFE-EDKB.flightplan",
		"Cessna 172 (D-EYYY).aircraft",
	}
}

// questions are what a flight can be flown otherwise by, in the order the
// page names the picks in, see drawn.Choices.
func questions() []string { return []string{"altitude", "power", "route", "aircraft"} }

// drawn is example.json: the example's flight as planned, and the choices of
// each of its questions with every pick of the others, as planner.d.ts has
// them.
type drawn struct {
	Flight jsontext.Value `json:"flight"`
	// Rows are what the choices are called, and Flown how they are flown,
	// each once: the same flight is a choice of every question, and has the
	// most of what there is to load.
	Rows  []jsontext.Value `json:"rows"`
	Flown []jsontext.Value `json:"flown"`
	// Choices are, by the question and then by the picks of the other ones,
	// see beside, the indexes in Rows and in Flown of each choice.
	Choices map[string]map[string][][2]int `json:"choices"`
}

// rowKeys are the members of a planner.d.ts Choice that depend on the
// question it answers. All others are how it is flown.
func rowKeys() []string {
	return []string{"id", "name", "short", "sub", "note", "planned", "plan", "plain"}
}

// example is example.json of version: all that the page's example needs, so
// that it answers for picks before planner.wasm, most of the page's download,
// is there. It is what planner.wasm answers to the same calls.
func (f files) example(version string) ([]byte, error) {
	planner := webplan.New(version)

	shown, err := f.exampleFlight(planner)
	if err != nil {
		return nil, err
	}

	var flight struct {
		ID      string            `json:"id"`
		Planned map[string]string `json:"planned"`
	}

	err = json.Unmarshal(shown, &flight)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errPlanner, err)
	}

	all, err := f.everyChoice(planner, flight.ID, flight.Planned)
	if err != nil {
		return nil, err
	}

	first := drawn{Flight: shown, Rows: nil, Flown: nil, Choices: map[string]map[string][][2]int{}}

	// In a steady order, or two builds of the same would differ.
	for _, question := range questions() {
		first.Choices[question] = map[string][][2]int{}

		for _, picks := range slices.Sorted(maps.Keys(all[question])) {
			first.Choices[question][picks], err = first.indexes(all[question][picks])
			if err != nil {
				return nil, err
			}
		}
	}

	made, err := json.Marshal(first, json.Deterministic(true))
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errPlanner, err)
	}

	return made, nil
}

// choice is a planner.d.ts Choice by its members.
type choice map[string]jsontext.Value

// everyChoice are the choices of each question of a flight, by the picks of
// the others, see beside: all that can be picked, one after the other. So it
// begins with what is planned and goes on with what the choices themselves
// can be picked by, as another route or aircraft may have others.
func (f files) everyChoice(
	planner *webplan.Planner, flight string, planned map[string]string,
) (map[string]map[string][]choice, error) {
	out, ids := map[string]map[string][]choice{}, map[string][]string{}
	for _, question := range questions() {
		out[question] = map[string][]choice{}
		ids[question] = []string{planned[question]}
	}

	for grown := true; grown; {
		grown = false

		for _, question := range questions() {
			for _, picks := range everyPick(ids, question) {
				key := beside(question, picks)

				_, isDone := out[question][key]
				if isDone {
					continue
				}

				list, err := f.choices(planner, flight, question, picks)
				if err != nil {
					return nil, err
				}

				out[question][key], grown = list, true

				for _, one := range list {
					var id string

					err = json.Unmarshal(one["id"], &id)
					if err != nil {
						return nil, fmt.Errorf("%w: %w", errPlanner, err)
					}

					if !slices.Contains(ids[question], id) {
						ids[question] = append(ids[question], id)
					}
				}
			}
		}
	}

	return out, nil
}

// everyPick are all combinations of ids, which are those of each question,
// but of the asked one's.
func everyPick(ids map[string][]string, asked string) []map[string]string {
	out := []map[string]string{{}}

	for _, question := range questions() {
		if question == asked {
			continue
		}

		var next []map[string]string

		for _, picks := range out {
			for _, id := range ids[question] {
				with := maps.Clone(picks)
				with[question] = id
				next = append(next, with)
			}
		}

		out = next
	}

	return out
}

// beside is the key of picks in drawn.Choices: those of all questions but
// the asked one. web/page/example.js makes the same.
func beside(asked string, picks map[string]string) string {
	var out []string

	for _, question := range questions() {
		if question != asked {
			out = append(out, picks[question])
		}
	}

	return strings.Join(out, "|")
}

// indexes puts the choices of list into d, but for what is there already,
// and is where each is.
func (d *drawn) indexes(list []choice) ([][2]int, error) {
	out := make([][2]int, 0, len(list))

	for _, one := range list {
		row, flown := choice{}, maps.Clone(one)

		for _, key := range rowKeys() {
			value, ok := one[key]
			if !ok {
				return nil, fmt.Errorf("%w: no %s in a choice", errPlanner, key)
			}

			row[key] = value
			delete(flown, key)
		}

		inRows, err := indexOf(&d.Rows, row)
		if err != nil {
			return nil, err
		}

		inFlown, err := indexOf(&d.Flown, flown)
		if err != nil {
			return nil, err
		}

		out = append(out, [2]int{inRows, inFlown})
	}

	return out, nil
}

// indexOf is where part is in all, at its end where it wasn't.
func indexOf(all *[]jsontext.Value, part choice) (int, error) {
	value, err := json.Marshal(part, json.Deterministic(true))
	if err != nil {
		return 0, fmt.Errorf("%w: %w", errPlanner, err)
	}

	index := slices.IndexFunc(*all, func(one jsontext.Value) bool {
		return bytes.Equal(one, value)
	})
	if index < 0 {
		index = len(*all)
		*all = append(*all, value)
	}

	return index, nil
}

// exampleFlight is the flight of the example's first file, once planner has
// all of them open.
func (f files) exampleFlight(planner *webplan.Planner) (jsontext.Value, error) {
	err := f.call(planner, "airports", map[string]any{}, exampleDir+airports, nil)
	if err != nil {
		return nil, err
	}

	var opened struct {
		List struct {
			Flights []jsontext.Value `json:"flights"`
		} `json:"list"`
	}

	for _, name := range exampleFiles() {
		err = f.call(planner, "open", map[string]any{"name": name}, exampleDir+name, &opened)
		if err != nil {
			return nil, err
		}
	}

	if len(opened.List.Flights) == 0 {
		return nil, fmt.Errorf("%w: no flight", errPlanner)
	}

	return opened.List.Flights[0], nil
}

// choices are those of a question of a flight with the picks of the others.
func (f files) choices(
	planner *webplan.Planner, flight, question string, picks map[string]string,
) ([]choice, error) {
	var answer struct {
		Choices []choice `json:"choices"`
	}

	err := f.call(planner, "choices", map[string]any{
		"flight": flight, "question": question, "picks": picks,
	}, "", &answer)

	return answer.Choices, err
}

// readable fails unless planner.wasm will take the page's airports, which
// are of the day and in no test: the page would open no file with others.
func (f files) readable(version string) error {
	return f.call(webplan.New(version), "airports", map[string]any{}, airports, nil)
}

// call has planner answer the call name with arg, and with file, unless
// that is "", into out, unless that is nil.
func (f files) call(planner *webplan.Planner, name string, arg any, file string, out any) error {
	var data []byte

	if file != "" {
		var ok bool

		data, ok = f[file]
		if !ok {
			return fmt.Errorf("%w: %s", errNoFile, file)
		}
	}

	asked, err := json.Marshal(arg)
	if err != nil {
		return fmt.Errorf("%w: %w", errPlanner, err)
	}

	answer, _ := planner.Call(name, asked, data)

	var failed struct {
		Error jsontext.Value `json:"error"`
	}

	err = json.Unmarshal(answer, &failed)
	if err != nil {
		return fmt.Errorf("%w: %w", errPlanner, err)
	}

	if failed.Error != nil {
		return fmt.Errorf("%w: %s %s: %s", errPlanner, name, file, failed.Error)
	}

	if out == nil {
		return nil
	}

	err = json.Unmarshal(answer, out)
	if err != nil {
		return fmt.Errorf("%w: %w", errPlanner, err)
	}

	return nil
}
