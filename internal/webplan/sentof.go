package webplan

import (
	"encoding/base64"
	"errors"
	"fmt"
	"slices"
)

// PageURL is where the planner's page is published.
const PageURL = "https://saschagrunert.de/skydemon-connect/"

// MaxLink is the longest address LinkTo makes with the aircraft's checklists,
// and the longest to hand to a browser, far beyond a trip's few thousand
// characters: it takes an answer's headers of some 256 KB at most.
const MaxLink = 128 << 10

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
// makes of them as a link, see send, but with the aircraft's checklists while it
// is no longer than MaxLink, so that an unchanged flight is the same file again
// as it goes back into SkyDemon's folder. aircraft is the .aircraft file of a
// route that only names its own, nil for none, and names are those of its points
// that the page can't tell by itself.
func LinkTo(file File, aircraft *File, number int, names []NamedPoint) (string, error) {
	p := New("")

	_, err := p.remember(Names{Names: names})
	if err != nil {
		return "", err
	}

	// First, so that the route has it as it opens. One that can't be read
	// leaves the route with its name alone, as on the page.
	if aircraft != nil {
		_, _ = p.openData(aircraft.Name, aircraft.Data)
	}

	_, err = p.openData(file.Name, file.Data)
	if err != nil {
		return "", err
	}

	arg, err := p.argOf(number)
	if err != nil {
		return "", about(file.Name, err)
	}

	link, err := p.addressOf(arg, asItIs)
	if err == nil && len(link) > MaxLink {
		link, err = p.addressOf(arg, withoutChecklists)
	}

	return link, err
}

// addressOf is the address that opens the page with what arg sends, of its files
// what less leaves of them: of a trip whose flights may not open as that, see
// together, the flight alone.
func (p *Planner) addressOf(arg SendArg, less lessOf) (string, error) {
	_, data, err := p.sendAs(arg, less)
	if err != nil && arg.Trip != "" {
		arg.Trip = ""
		_, data, err = p.sendAs(arg, less)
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
