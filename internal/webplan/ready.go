package webplan

import (
	"embed"
	"strings"
)

// The ready-made aircraft are for a pilot without SkyDemon: a route as text can
// be flown in one, see paste, and all the page has works with that. Their
// figures are those of a handbook, its sample weighing for the empty weight, so
// none is an aircraft there is: each says so in its name, which every file made
// with it has, too. docs/web.md has where the figures are from, and
// ready_internal_test.go compares them with it.

//go:embed ready/*.aircraft
var readyFiles embed.FS

// readyOnly is in the name of every ready-made aircraft and, as simOnly in
// those made of a SimBrief plan, in that of every file made of a route in one.
const readyOnly = "(sim only)"

// readyCraft is the ready-made aircraft of the name.
func readyCraft(name string) (*craft, error) {
	file := strings.TrimSuffix(name, " "+readyOnly)

	data, err := readyFiles.ReadFile("ready/" + file + aircraftExt)
	if err != nil || file == name {
		return nil, problem(ProblemBadCall, "no ready-made aircraft "+name)
	}

	return readCraft(data)
}

// isSimOnly reports whether an aircraft or a file of the name is for the
// simulator only.
func isSimOnly(name string) bool {
	return strings.Contains(name, simOnly) || strings.Contains(name, readyOnly)
}

// withoutSimOnly is name without what says that.
func withoutSimOnly(name string) string {
	return strings.Join(strings.Fields(
		strings.NewReplacer(simOnly, " ", readyOnly, " ").Replace(name)), " ")
}

// simMark is what the name of a file made with c says of the simulator, "" for
// one that isn't for that only.
func (c *craft) simMark() string {
	switch {
	case c == nil || !c.Head.SimulatorOnly:
		return ""
	case strings.Contains(c.Plane.Name, readyOnly):
		return readyOnly
	}

	return simOnly
}

// simMark is that of a file made of r.
func (r *planned) simMark() string {
	head := &r.File.Head

	switch {
	case head.Kind == FileSimBrief || ofSimBrief(head.Name):
		return simOnly
	case strings.Contains(head.Name, readyOnly):
		return readyOnly
	}

	return r.Craft.simMark()
}
