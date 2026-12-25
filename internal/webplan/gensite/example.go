package main

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"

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

// drawn is example.json: the example's flight as planned and the choices
// of each of its questions, as planner.d.ts has them. Altitudes are the
// choices of each of its routes by the route's ID: one may have more than
// the others, and the drawing keeps room for that.
type drawn struct {
	Flight    jsontext.Value            `json:"flight"`
	Choices   map[string]jsontext.Value `json:"choices"`
	Altitudes map[string]jsontext.Value `json:"altitudes"`
}

// example is example.json of version: what the page draws first, before
// planner.wasm, most of its download, is there. It is what planner.wasm
// answers to the same calls, so nothing changes once it is.
func (f files) example(version string) ([]byte, error) {
	planner := webplan.New(version)

	shown, err := f.exampleFlight(planner)
	if err != nil {
		return nil, err
	}

	first := drawn{
		Flight:    shown,
		Choices:   map[string]jsontext.Value{},
		Altitudes: map[string]jsontext.Value{},
	}

	var flight struct {
		ID        string   `json:"id"`
		Questions []string `json:"questions"`
		Routes    []struct {
			ID string `json:"id"`
		} `json:"routes"`
	}

	err = json.Unmarshal(first.Flight, &flight)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errPlanner, err)
	}

	for _, question := range flight.Questions {
		first.Choices[question], err = f.choices(planner, flight.ID, question, map[string]string{})
		if err != nil {
			return nil, err
		}
	}

	for _, route := range flight.Routes {
		first.Altitudes[route.ID], err = f.choices(planner, flight.ID, "altitude",
			map[string]string{"route": route.ID})
		if err != nil {
			return nil, err
		}
	}

	made, err := json.Marshal(first, json.Deterministic(true))
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errPlanner, err)
	}

	return made, nil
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
) (jsontext.Value, error) {
	var answer struct {
		Choices jsontext.Value `json:"choices"`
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
