package main

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"

	"github.com/saschagrunert/skydemon-connect/internal/webplan"
)

// airports are the names of a route's airfields and radio aids.
const airports = "airports.txt"

var errPlanner = errors.New("the planner refuses it")

// readable fails unless planner.wasm will take the page's airports, which
// are of the day and in no test: the page would open no file with others.
func (f files) readable(version string) error {
	data, ok := f[airports]
	if !ok {
		return fmt.Errorf("%w: %s", errNoFile, airports)
	}

	answer, _ := webplan.New(version).Call("airports", []byte("{}"), data)

	var failed struct {
		Error jsontext.Value `json:"error"`
	}

	err := json.Unmarshal(answer, &failed)
	if err != nil {
		return fmt.Errorf("%w: %w", errPlanner, err)
	}

	if failed.Error != nil {
		return fmt.Errorf("%w: %s: %s", errPlanner, airports, failed.Error)
	}

	return nil
}
