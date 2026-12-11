package main

import (
	"cmp"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
)

// Texts of Import latest SimBrief plan.
const (
	importingText = "Your latest SimBrief plan is being imported."
	// savedText is of the plan, see planText, and the file's name.
	savedText = "Saved SimBrief's plan %s as %s in SkyDemon's Routes folder: open it in SkyDemon."
	// checkText starts the warning of a plan that may not be the one
	// flown, see check.
	checkText = "Check it is the plan you want: "
	// noAircraftText follows savedText for a plan whose registration
	// none of SkyDemon's aircraft has.
	noAircraftText = " No aircraft of its registration in SkyDemon: pick the aircraft in " +
		"SkyDemon."
	// unrecordedText follows the alternate's text where the record of
	// the file couldn't be written, so that the route server doesn't
	// know the alternate's route, see simbrief.Withheld.
	unrecordedText = " SkyDemonConnect couldn't note the file as its own, so the " +
		"alternate's route is handed out as any route of several, after landing at the " +
		"destination."
	// keptText is of the plan, see simbrief.Plan.Name, and the file's
	// name, which the pilot changed since, see simbriefImport.keep.
	keptText = "SimBrief's plan %s is already imported as %s, and you changed it in " +
		"SkyDemon since: yours is kept. A newer plan from SimBrief replaces it."
	// servedText follows savedText while SkyDemon routes are on.
	servedText = " It is now the route the avionics and the EFB app get."
)

// localAppName stands for SkyDemonConnect's folder in %LOCALAPPDATA%, and
// profileName for the user's profile, in what the EFB app is told, see
// efbText.
const (
	localAppName = `%LOCALAPPDATA%\SkyDemonConnect`
	profileName  = "%USERPROFILE%"
)

// efbText is text, of now, for the EFB app: the Documents folder as
// documentsName, as inDocuments has it, appDir as localAppName and the
// user's profile, which holds both as a rule, as profileName, also in
// Windows' \\?\ form of a long path, so that no path in it holds the
// Windows user name, e.g. one of a Routes folder that isn't there: any
// MSFS package may ask as the EFB app does, and read the answer. The log
// has them in full.
func (s *simbriefImport) efbText(text string) string {
	// A folder not known is in no text.
	docs, _ := s.docs()
	home, _ := s.home()

	return withoutUserFolders(text, docs, s.appDir, home)
}

// withoutUserFolders is text with docs, the Documents folder, as
// documentsName, app, appDir, as localAppName and home, the user's
// profile, as profileName, see efbText; each "" for none.
func withoutUserFolders(text, docs, app, home string) string {
	text = withoutDocuments(text, docs)
	text = withoutFolder(text, app, localAppName)

	return withoutFolder(text, home, profileName)
}

// withoutFolder is text with dir, also in Windows' \\?\ form of a long
// path, as name, whatever its case, as Windows takes a path typed in
// another; text as it is without dir.
func withoutFolder(text, dir, name string) string {
	if dir == "" {
		return text
	}

	text = replaceFold(text, `\\?\`+dir, name)

	return replaceFold(text, dir, name)
}

// replaceFold is text with each old, whatever its case, as repl.
func replaceFold(text, old, repl string) string {
	var b strings.Builder

	for i := 0; i < len(text); {
		if end := i + len(old); end <= len(text) && strings.EqualFold(text[i:end], old) {
			b.WriteString(repl)

			i = end

			continue
		}

		b.WriteByte(text[i])
		i++
	}

	return b.String()
}

// unreachableText is what the box says without an answer from SimBrief;
// the log has the error.
const unreachableText = "Couldn't reach SimBrief: check the internet connection, then try again."

// fetchFailedText says why SimBrief's plan didn't come.
func fetchFailedText(err error) string {
	switch {
	case errors.Is(err, simbrief.ErrNoPlan):
		return "SimBrief has no flight plan for your SimBrief user yet: generate one there first."
	case errors.Is(err, simbrief.ErrUnknownUser):
		return "SimBrief doesn't know your SimBrief user: check the username or pilot ID in " +
			"Settings… in the tray menu."
	case errors.Is(err, simbrief.ErrRefused):
		return prose.FullStop(err)
	case errors.Is(err, simbrief.ErrUnreachable):
		return unreachableText
	}

	return "Couldn't get your latest plan from SimBrief: " + prose.FullStop(err)
}

// savedText is what to tell of plan saved as the file name, with notes:
// a warning first, see check, which the log has too, then savedText,
// the notes and, while served, servedText.
func (s *simbriefImport) savedText(plan *simbrief.Plan, name, notes string) string {
	text := fmt.Sprintf(savedText, s.planText(plan), name) + notes
	if s.served {
		text += servedText
	}

	if check := s.check(plan); check != "" {
		s.log.Printf("simbrief: %s", check)

		text = check + " " + text
	}

	return text
}

// orDash is s, "-" for "".
func orDash(s string) string {
	if s == "" {
		return "-"
	}

	return s
}

// planText is plan as savedText names it: its departure and
// destination, and how long ago SimBrief made it, if it says, e.g.
// "EDDK–EDLN, made 3 days ago,".
func (s *simbriefImport) planText(plan *simbrief.Plan) string {
	if plan.Generated.IsZero() {
		return plan.Name()
	}

	return plan.Name() + ", made " + ageText(s.clock().Sub(plan.Generated)) + ","
}

// ageText is how long ago an age of d was, e.g. "3 days ago": "just now"
// under a minute, also ahead of the PC's clock.
func ageText(d time.Duration) string {
	const day = 24 * time.Hour

	switch {
	case d < time.Minute:
		return "just now"
	case d < time.Hour:
		return countText(int(d/time.Minute), "minute") + " ago"
	case d < 2*day:
		return countText(int(d/time.Hour), "hour") + " ago"
	}

	return countText(int(d/day), "day") + " ago"
}

// countText is n of what, e.g. "1 hour" or "3 days".
func countText(n int, what string) string {
	if n == 1 {
		return "1 " + what
	}

	return strconv.Itoa(n) + " " + what + "s"
}

// staleAfter is how old a plan is warned of, see check: older than a
// flight planned for the same day.
const staleAfter = 12 * time.Hour

// check warns of a plan that may not be the one the pilot means to fly,
// though it is saved all the same: one SimBrief made more than staleAfter
// ago, or one whose departure is more than routeserver.NearStartNM from
// the sim's aircraft on the ground, as the route server has it, as for a
// route's start; "" for none.
func (s *simbriefImport) check(plan *simbrief.Plan) string {
	var why []string

	if !plan.Generated.IsZero() && s.clock().Sub(plan.Generated) > staleAfter {
		why = append(why, "it is more than 12 hours old")
	}

	if nm, ok := s.awayNM(plan); ok {
		why = append(why, "the aircraft is on the ground "+nmText(nm)+" from "+
			cmp.Or(plan.Origin, unknownICAO)+", its departure")
	}

	if len(why) == 0 {
		return ""
	}

	return checkText + strings.Join(why, ", and ") + "."
}

// tenthsNM are what nmText rounds up to.
const tenthsNM = 10

// nmText is a distance of nm, more than routeserver.NearStartNM, rounded
// up to a tenth, e.g. "5.1 NM": never the 5 NM it is more than.
func nmText(nm float64) string {
	return strconv.FormatFloat(math.Ceil(nm*tenthsNM)/tenthsNM, 'f', 1, 64) + " NM"
}

// awayNM is how far, in NM, the sim's aircraft on the ground is from
// plan's departure, ok if more than routeserver.NearStartNM: not without
// a flight or its position, nor in the air.
func (s *simbriefImport) awayNM(plan *simbrief.Plan) (float64, bool) {
	if s.flight == nil || len(plan.Points) == 0 {
		return 0, false
	}

	f, ok := s.flight()

	sample := f.Sample
	if !ok || !sample.OnGround || !position.ValidLatLon(sample.Lat, sample.Lon) ||
		sample.IsNullIsland() {
		return 0, false
	}

	start := plan.Points[0]
	m := position.DistanceM(sample.Lat, sample.Lon, start.Lat, start.Lon)

	return m / position.MetersPerNM, m > routeserver.NearStartNM*position.MetersPerNM
}

// unknownICAO is told for an ICAO code SimBrief left out.
const unknownICAO = "ZZZZ"

// alternateText is what to tell of plan's alternate, its second route,
// with its cruise profile, of SkyDemon's aircraft found or not: "" without
// one.
func alternateText(plan *simbrief.Plan, found bool) string {
	alt := plan.Alternate
	if alt == nil {
		if altErr, ok := errors.AsType[*simbrief.AlternateError](plan.AlternateErr); ok {
			return " The alternate " + cmp.Or(altErr.Ident, unknownICAO) + " is left out: " +
				prose.FullStop(altErr.Err)
		}

		return ""
	}

	text := " The alternate " + cmp.Or(alt.Ident, unknownICAO) + " is its second route, from " +
		cmp.Or(plan.Destination, unknownICAO)
	if proc := alt.Procedures.String(); proc != "" {
		text += ", " + proc
	}

	text += "."

	if c := alt.Cruise.String(); found && c != "" {
		text += " The alternate's cruise profile: " + c + "."
	}

	return text
}
