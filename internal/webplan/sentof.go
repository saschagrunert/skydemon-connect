package webplan

import (
	"encoding/base64"
	"errors"
	"fmt"
	"slices"

	"github.com/saschagrunert/skydemon-connect/internal/userwaypoints"
)

// PageURL is where the planner's page is published.
const PageURL = "https://saschagrunert.de/skydemon-connect/"

// openFragment is what link.js reads the files of a link behind, see linkOf
// there.
const openFragment = "#open="

// File is a file of the pilot's, by its name without a folder.
type File struct {
	Name string
	Data []byte
}

var errNotIn = errors.New("its route isn't in the file any more")

// LinkTo is the address that opens the page with the route numbered number of
// file, a .flightplan, and the other flights of its trip: what the page itself
// makes of them as a link, see send. aircraft is the .aircraft file of a route
// that only names its own, nil for none, and own are the pilot's user waypoints
// on it, which no other page can name.
func LinkTo(file File, aircraft *File, number int, own []userwaypoints.Waypoint) (string, error) {
	p := New("")
	p.known.addOwn(own)

	// First, so that the route has it as it opens. One that can't be read
	// leaves the route with its name alone, as on the page.
	if aircraft != nil {
		_, _ = p.openData(aircraft.Name, aircraft.Data)
	}

	_, err := p.openData(file.Name, file.Data)
	if err != nil {
		return "", err
	}

	arg, err := p.argOf(number)
	if err != nil {
		return "", about(file.Name, err)
	}

	_, data, err := p.send(arg)
	if err != nil && arg.Trip != "" {
		// Its flights may not open as that trip, see together.
		arg.Trip = ""
		_, data, err = p.send(arg)
	}

	if err != nil {
		return "", fmt.Errorf("the link: %w", err)
	}

	return PageURL + openFragment + base64.RawURLEncoding.EncodeToString(data), nil
}

// argOf has the flight of the open file's route numbered number sent by that
// route, with its trip, if any.
func (p *Planner) argOf(number int) (SendArg, error) {
	for _, one := range p.flights {
		i := slices.IndexFunc(one.Routes, func(r *planned) bool { return r.Route.Number == number })
		if i < 0 {
			continue
		}

		id := one.Head.ID
		arg := SendArg{
			Flight: id, Trip: "", Picks: map[string]Picks{id: {Route: one.Routes[i].Head.ID}},
		}

		for _, trip := range p.trips {
			if slices.Contains(trip.Head.Flights, id) {
				arg.Trip = trip.Head.ID
			}
		}

		return arg, nil
	}

	return SendArg{}, errNotIn
}
