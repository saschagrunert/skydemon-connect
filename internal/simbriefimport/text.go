package simbriefimport

import (
	"cmp"
	"errors"
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

// Texts of Import latest SimBrief plan.
const (
	importingText = "Your latest SimBrief plan is being imported."
	// savedText is of the plan, see planText, and the file's name.
	savedText = "Saved SimBrief's plan %s as %s in SkyDemon's Routes folder" + openHint
	// checkText starts the warning of a plan that may not be the one
	// flown, see check.
	checkText = "Check it is the plan you want: "
	// noAircraftText follows savedText for a plan whose registration
	// none of SkyDemon's aircraft has.
	noAircraftText = " No aircraft of its registration in SkyDemon: pick the aircraft in " +
		"SkyDemon."
	// askText asks whether to replace the file, of the plan and the
	// file's name, which the pilot changed since, see Import.keepOrAsk.
	askText = "SimBrief's plan %s is already imported as %s, and you changed it in " +
		"SkyDemon since (e.g. fuel or payload). Replace it with SimBrief's plan?"
	// askOlderText asks it of the file's name and the plan, where SkyDemon
	// saved a route of before over it, see routeserver.Config.SimBriefOver.
	askOlderText = "%s holds an older route, which SkyDemon saved over your SimBrief plan %s. " +
		"Replace it with SimBrief's plan?"
	// noQuestionText answers a question no longer open, see
	// Import.takeQuestion, as routeserver.ErrNoQuestion does.
	noQuestionText = "The question is no longer open, so nothing is replaced: import again."
	// answerBusyText answers the tray's question while another import
	// runs, see Import.answerTray.
	answerBusyText = "Your latest SimBrief plan is being imported, so nothing is replaced: " +
		"import again once it is done."
	// servedText follows savedText while SkyDemon routes are on.
	servedText = " It is now the route the avionics and the EFB app get."
	// saveFailedText starts why the plan couldn't be saved, see
	// Import.saveFailedText.
	saveFailedText = "Couldn't save the plan"
	// keptCopyText follows what is told of a plan that replaced the
	// pilot's changes, of the file that keeps them, see
	// Import.keepChanges; keptFailedText starts why it couldn't, which
	// saves nothing, see Import.keptFailedText, and notSavedText follows
	// it but before Controlled folder access's hint.
	keptCopyText   = " Your changed route is kept as %s."
	keptFailedText = "Couldn't keep your changes"
	notSavedText   = ", so SimBrief's plan isn't saved: "
	// stepsLeftText is a balloon's of changes of altitude left out, short of
	// why, which Plan.StepsText has, to fit behind keptCopyText.
	stepsLeftText = " SimBrief's changes of altitude are left out: set them in SkyDemon."
	// keptText answers keep to an import's question, see Import.answer,
	// of the file's name and the plan, and keptOlderText to askOlderText.
	keptText = "%s keeps your changes: SimBrief's plan %s isn't imported again, only a new " +
		"one you generate there."
	keptOlderText = "%s keeps the older route: SimBrief's plan %s isn't imported again, only a " +
		"new one you generate there."
	// savedBriefText, askBriefText, askOlderBriefText and keptBriefText are
	// savedText, of the plan, see planText, askText, askOlderText and keptText
	// for the EFB app, see briefly.
	savedBriefText    = "SimBrief %s imported%s."
	askBriefText      = "You changed the imported plan in SkyDemon. Replace it?"
	askOlderBriefText = "SkyDemon saved an older route over the imported plan. Replace it?"
	keptBriefText     = "Yours is kept."
)

// efbText is text, of now, for the EFB app: the Documents folder as
// userfolders.DocumentsName, as userfolders.InDocuments has it, appDir as
// userfolders.LocalAppName and the user's profile, which holds both as a
// rule, as userfolders.ProfileName, also in Windows' \\?\ form of a long
// path, so that no path in it holds the Windows user name, e.g. one of a
// Routes folder that isn't there: any MSFS package may ask as the EFB
// app does, and read the answer. The log has them in full.
func (s *Import) efbText(text string) string {
	// A folder not known is in no text.
	docs, _ := s.docs()
	home, _ := s.home()

	return userfolders.Hide(text, docs, s.appDir, home)
}

// unreachableText is what the box says without an answer from SimBrief;
// the log has the error.
const unreachableText = "Couldn't reach SimBrief: check the internet connection, then try again."

// FetchFailedText says why SimBrief's plan didn't come.
func FetchFailedText(err error) string {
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

// saved is what to tell of plan saved as the file name, with notes: a
// warning first, see check, which the log has too, then savedText, the
// notes and, while served, servedText. In the tray's box they are apart:
// the warning, then what was saved, which servedText is of, then a line
// for each note.
func (s *Import) saved(plan *simbrief.Plan, name string, notes []string) outcome {
	text := fmt.Sprintf(savedText, s.planText(plan), name)
	box := text

	text += strings.Join(notes, "")
	if s.served {
		text += servedText
		box += servedText
	}

	lines := []string{box, ""}

	for _, note := range notes {
		if note != "" {
			lines = append(lines, strings.TrimSpace(note))
		}
	}

	box = strings.Join(lines, "\n")

	check := s.check(plan)
	if check != "" {
		s.log.Printf("simbrief: %s", check)

		text = check + " " + text
		box = check + "\n\n" + box
	}

	return outcome{
		text: text, box: box, warns: check != "", opens: s.canOpen(), isErr: false, ask: "",
	}
}

// briefly is what the EFB app shows of plan saved, on lines of their own:
// check's warning, that it is imported, with kept, see outcome, and each of
// toCheck, what the pilot has to look at, not what the page shows with the
// route, as its SID and STAR, its fuel, its payload and its alternate.
func (s *Import) briefly(plan *simbrief.Plan, kept string, toCheck []string) string {
	made := strings.TrimSuffix(strings.TrimPrefix(s.planText(plan), plan.Name()), ",")
	saved := fmt.Sprintf(savedBriefText, plan.Name(), made) + kept
	lines := slices.Concat([]string{s.check(plan), saved}, toCheck)

	for i, line := range lines {
		lines[i] = strings.TrimSpace(line)
	}

	return strings.Join(slices.DeleteFunc(lines, func(l string) bool { return l == "" }), "\n")
}

// planText is plan as savedText names it: its departure and
// destination, and how long ago SimBrief made it, if it says, e.g.
// "EDDK-EDLN, made 3 days ago,".
func (s *Import) planText(plan *simbrief.Plan) string {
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
		return prose.Count(int(d/time.Minute), "minute") + " ago"
	case d < 2*day:
		return prose.Count(int(d/time.Hour), "hour") + " ago"
	}

	return prose.Count(int(d/day), "day") + " ago"
}

// check warns of a plan that may not be the one the pilot means to fly,
// though it is saved all the same: one SimBrief made more than
// simbrief.StaleAfter ago, but for one planned ahead, see
// simbrief.Plan.Stale, or one whose departure is more than
// routeserver.NearStartNM from the sim's aircraft on the ground, as the
// route server has it, as for a route's start; "" for none.
func (s *Import) check(plan *simbrief.Plan) string {
	var why []string

	if plan.Stale(s.clock()) {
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

// tenthsNM are what nmText rounds to, below wholeNM, whole NM from it;
// beyondNM puts a distance just beyond a tenth, e.g. 5.0 NM and a little
// more, in the next tenth up.
const (
	tenthsNM = 10
	wholeNM  = 10
	beyondNM = 1e-9
)

// nmText is distance, in NM, more than routeserver.NearStartNM, as the
// MFD and the EFB app give it, see nmText in shared/helpers.js: to a
// tenth below 10 NM, e.g. "5.4 NM", just beyond 5 NM rounded up, e.g.
// "5.1 NM", never the 5 NM it is more than; else whole, e.g. "42 NM".
func nmText(distance float64) string {
	tenths := math.Round(distance*tenthsNM) / tenthsNM
	if tenths <= routeserver.NearStartNM {
		tenths = math.Ceil(distance*tenthsNM+beyondNM) / tenthsNM
	}

	if tenths < wholeNM {
		return strconv.FormatFloat(tenths, 'f', 1, 64) + " NM"
	}

	return strconv.FormatFloat(math.Round(distance), 'f', 0, 64) + " NM"
}

// awayNM is how far, in NM, the sim's aircraft on the ground is from
// plan's departure, ok if more than routeserver.NearStartNM: not without
// a flight or its position, nor in the air.
func (s *Import) awayNM(plan *simbrief.Plan) (float64, bool) {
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

// pickYoursText ends matchText's sentences.
const pickYoursText = ": pick yours in SkyDemon if it isn't."

// matchText is what to tell of SkyDemon's aircraft matched for plan,
// see simbrief.Match, with files of aircraft unread or not, where it may
// not be the plan's: of several of the registration the one alikeText
// tells, of those of the plan's type, or of all, as none is of the type, or
// the one of its model, or of none the only one of the type; or the only
// one of the registration where it is of another type, see otherType. ""
// for any other one of the registration alone, or the one of the type of
// several.
func matchText(plan *simbrief.Plan, matched *simbrief.Matched, unread bool) string {
	with := prose.OneLineAll(matched.Registration)

	switch {
	case matched.Registered == 0:
		why := "none has SimBrief's registration " + prose.OneLineAll(plan.Registration)
		if plan.Registration == "" {
			why = "SimBrief's plan gives no registration"
		}

		return " The route has SkyDemon's only " + plan.AircraftType + ", " +
			simbrief.AircraftName(&matched.Aircraft) + ", as " + why + pickYoursText
	case matched.Registered == 1:
		return otherTypeText(plan, matched)
	case matched.ByType && matched.OfType <= 1:
		return ""
	case matched.ByType:
		return alikeText(matched, with+" of type "+plan.AircraftType, "")
	case matched.ByModel:
		return fmt.Sprintf(" The route has SkyDemon's %s, of its %d aircraft of %s the one like "+
			"SimBrief's %s", cmp.Or(prose.OneLineAll(matched.Name), with), matched.Registered,
			with, plan.AircraftType) + pickYoursText
	}

	why := "none is of type " + plan.AircraftType
	switch {
	case plan.AircraftType == "":
		why = "SimBrief's plan gives no type"
	case unread:
		why = "none that could be read is of type " + plan.AircraftType
	}

	return alikeText(matched, with, ", as "+why)
}

// alikeText is matchText's sentence of the one picked of several of
// SkyDemon's aircraft of a kind, a registration and maybe a type, which
// match alike, e.g. "D-EXXA", and why those: of those of SimBrief's weight,
// see simbrief.Matched.PickWeight, the only one, or the newest route's, see
// Import.pickNewest, else the first.
func alikeText(matched *simbrief.Matched, kind, why string) string {
	if matched.ByWeight {
		kind += " whose maximum takeoff weight fits SimBrief's"
	}

	which := fmt.Sprintf("the first of its %d aircraft of %s", len(matched.Alike), kind)

	switch {
	case len(matched.Alike) == 1:
		which = "its only aircraft of " + kind
	case matched.Newest:
		which = fmt.Sprintf("of its %d aircraft of %s the one your newest route has",
			len(matched.Alike), kind)
	}

	end := why + pickYoursText
	if matched.ByType && len(matched.Alike) == 1 {
		// Of the plan's type and weight, it is the plan's, not to check.
		end = "."
	}

	return fmt.Sprintf(" The route has SkyDemon's %s, %s",
		prose.OneLineAll(cmp.Or(matched.Name, matched.Registration)), which) + end
}

// urgent are the notes a balloon has room for one or two of, see
// urgentNotes.
type urgent [3]string

// urgentNotes are what a balloon tells of plan as far as it has room, the
// first first, each "" for none: of SkyDemon's aircraft matched, nil for
// none, over, that it is too heavy, see simbrief.Overweight; that the plan's
// changes of altitude are left out, stepsLeftText; then match, matchText's,
// where the aircraft is of another type, whose load isn't what to change,
// else, where it isn't too heavy, compared, simbrief.Compare's, how it
// differs from SimBrief's.
func urgentNotes(
	plan *simbrief.Plan, matched *simbrief.Matched, match, compared, over string,
) urgent {
	steps := ""
	if plan.StepsErr != nil {
		steps = stepsLeftText
	}

	if matched != nil && simbrief.OtherType(plan, &matched.Aircraft) {
		return urgent{steps, match}
	}

	if over != "" {
		compared = ""
	}

	return urgent{over, steps, compared}
}

// otherTypeText is matchText's of SkyDemon's only aircraft of the plan's
// registration: "" but for one of another type, see otherType.
func otherTypeText(plan *simbrief.Plan, matched *simbrief.Matched) string {
	if !otherType(plan, matched) {
		return ""
	}

	with := prose.OneLineAll(matched.Registration)

	return fmt.Sprintf(" The route has SkyDemon's %s, its only aircraft of %s, of type %s, "+
		"not SimBrief's %s", cmp.Or(prose.OneLineAll(matched.Name), with), with,
		simbrief.TypeOf(&matched.Aircraft), plan.AircraftType) + pickYoursText
}

// otherType reports whether matched is SkyDemon's only aircraft of plan's
// registration, but neither of its type nor of its model, each of a type:
// many pilots have one registration for several aircraft.
func otherType(plan *simbrief.Plan, matched *simbrief.Matched) bool {
	return matched.Registered == 1 && simbrief.OtherType(plan, &matched.Aircraft)
}

// alternateText is what to tell of plan's alternate, the route's in
// SkyDemon: "" without one.
func alternateText(plan *simbrief.Plan) string {
	alt := plan.Alternate
	if alt == nil {
		if altErr, ok := errors.AsType[*simbrief.AlternateError](plan.AlternateErr); ok {
			return " The alternate " + cmp.Or(altErr.Ident, unknownICAO) + " is left out: " +
				prose.FullStop(altErr.Err)
		}

		return ""
	}

	return " SimBrief's alternate " + cmp.Or(alt.Ident, unknownICAO) +
		" is set as the route's alternate."
}
