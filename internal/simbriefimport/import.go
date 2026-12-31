package simbriefimport

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/saschagrunert/skydemon-connect/internal/background"
	"github.com/saschagrunert/skydemon-connect/internal/balloon"
	"github.com/saschagrunert/skydemon-connect/internal/fileio"
	"github.com/saschagrunert/skydemon-connect/internal/flightplan"
	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/prose"
	"github.com/saschagrunert/skydemon-connect/internal/routeserver"
	"github.com/saschagrunert/skydemon-connect/internal/simbrief"
	"github.com/saschagrunert/skydemon-connect/internal/userfolders"
)

const (
	// UserFile holds the pilot's SimBrief username or pilot ID, on
	// its first line, in appDir. There is no flag for it, as for the
	// openAIP key: flags end up in exe.xml and in the log.
	UserFile = "simbrief-user.txt"
	// simbriefRecordFile, in appDir, records the routes the import wrote,
	// to tell them from the pilot's while unchanged, see
	// simbrief.NewestCruise.
	simbriefRecordFile = "simbrief-written.json"
	// importWait bounds an import, SimBrief's answer and the file
	// written, the EFB app's as the route server does.
	importWait = routeserver.ImportWait
)

// userErrText is what an import tells of err, User's error.
func userErrText(err error) string {
	switch {
	case errors.Is(err, ErrNoUserFile):
		return "No SimBrief user set up: type it in Settings… in the tray menu."
	case errors.Is(err, userfolders.ErrNoAppDir):
		return "No SimBrief user can be set up: Windows gives SkyDemonConnect no folder " +
			"for its settings (%LOCALAPPDATA%)."
	}

	return "Couldn't read your SimBrief user: " + prose.FullStop(err)
}

// ErrNoUserFile is UserFile not there, or empty.
var ErrNoUserFile = errors.New("no SimBrief user set up")

// User is the user of the first line of UserFile in dir
// that isn't blank, and the file's path, which is there also with an
// error: userfolders.ErrNoAppDir without dir.
func User(dir string) (simbrief.User, string, error) {
	if dir == "" {
		return simbrief.User{}, `%LOCALAPPDATA%\SkyDemonConnect\` + UserFile, userfolders.ErrNoAppDir
	}

	path := filepath.Join(dir, UserFile)

	text, err := userfolders.ReadAppFile(path)

	switch {
	case errors.Is(err, os.ErrNotExist):
		return simbrief.User{}, path, ErrNoUserFile
	case err != nil:
		return simbrief.User{}, path, err
	}

	line := userfolders.FirstLine(text)
	if line == "" {
		return simbrief.User{}, path, ErrNoUserFile
	}

	u, err := simbrief.ParseUser(line)
	if err != nil {
		return simbrief.User{}, path, fmt.Errorf("%s: %w", filepath.Base(path), err)
	}

	return u, path, nil
}

// RecordFile is the import's record in dir, "" without dir: none.
func RecordFile(dir string) string {
	if dir == "" {
		return ""
	}

	return filepath.Join(dir, simbriefRecordFile)
}

// Import imports the pilot's latest SimBrief plan into SkyDemon's
// routes, for the tray, in the background, and for the EFB app, through
// the route server: one at a time of either.
type Import struct {
	log *log.Logger
	// appDir holds UserFile and simbriefRecordFile; "" for none.
	appDir string
	// routes is the folder of SkyDemon's routes.
	routes func() (string, error)
	// latest fetches the user's latest plan: simbrief.Client's, or a
	// test's.
	latest func(context.Context, simbrief.User) (*simbrief.Plan, error)
	// saveFile writes a plan into SkyDemon's routes folder: simbrief.Writer.Save,
	// or a test's.
	saveFile func(dir string, p *simbrief.Plan, a *flightplan.Aircraft, record string,
		l *log.Logger) error
	// keepFile keeps the pilot's changes to simbrief.FileName, see
	// keepChanges: simbrief.Writer.KeepChanges, or a test's.
	keepFile func(dir, record string) (string, error)
	// writer tells what became of the plan saved last, see SavedOver.
	writer *simbrief.Writer
	// docs is the Documents folder, for userfolders.BlockedText and
	// efbText; home the user's profile, for efbText.
	docs func() (string, error)
	home func() (string, error)
	// program and openFile are Config's Program and Open, see Open.
	program  func() (string, error)
	openFile func(path string) error
	// served: SkyDemon routes are on, which hand the plan saved, the
	// newest route, to the avionics and the EFB app.
	served bool
	// flight is the sim's aircraft in its flight, as the route server has
	// it, nil for none; clock is the time: time.Now, or a test's. By
	// them the import warns of a plan that may not be the one flown, see
	// check.
	flight func() (position.Flight, bool)
	clock  func() time.Time
	// reply shows a balloon that answers the pilot's click in the tray,
	// nil for none.
	reply func(b *balloon.Balloon)
	// auto is whether new plans are imported by themselves, see Run, and
	// msfs and tell are Config's for it. seen is what is noted of plans.
	auto atomic.Bool
	msfs func() bool
	tell func(b *balloon.Balloon, over func() bool)
	seen noteFile[seenRecord]
	// fails is of the looks for a new plan that brought none in, saves
	// counts the plans saved, see importedSince.
	fails lookFails
	saves atomic.Int64
	// work runs the import, the tray's in the background, the EFB app's
	// in its request's.
	work background.Work

	// turn is held by the import or the look running, see take.
	turn sync.Mutex

	mu sync.Mutex
	// cancel ends the import running, the tray's or the EFB app's, nil
	// without, see take, and endLook the last look for a new plan, nil
	// before one.
	cancel, endLook context.CancelFunc
	// closed: the app is stopping, nothing more is imported.
	closed bool
	// question is the one an import of the pilot's asked last, not
	// answered yet, nil for none, see keepOrAsk.
	question *question
}

// ForTray is Import latest SimBrief plan of the tray, see startWith: what
// fits a balloon whole, without a warning that the plan may not be the
// one wanted, see check, is told in one, as a reply to the click, see
// Config.Reply; anything else in a box, through report, so that nothing
// is cut, or through warn with that warning. A plan saved that SkyDemon
// can open now, see Open, is opened by a click on the balloon, or by Yes
// in the box, which ask shows then. Where simbrief.FileName holds the
// plan, changed in SkyDemon since, ask asks the pilot whether to replace
// it, in a box with Yes and No, and hands answer the reply, and whether
// the pilot gave it: not for a box never shown, which keeps the pilot's
// changes, as No does; Yes replaces it in the background, told alike, see
// answer.
func (s *Import) ForTray(
	report func(text string, isErr bool),
	warn func(text string),
	ask func(text string, answer func(replace, answered bool)),
) {
	tell := s.trayTell(report, warn, ask)

	s.startWith(askTray, func(out outcome) {
		if out.ask == "" {
			tell(out)

			return
		}

		ask(out.text, func(replace, answered bool) {
			s.answerTray(out.ask, replace, answered, tell)
		})
	})
}

// ForEFB imports for the EFB app's Import latest SimBrief plan, see
// routeserver.Importer: as start does for the tray, but now, within ctx,
// and with the same texts, see imported. Where simbrief.FileName holds the
// plan, changed in SkyDemon since, it asks whether to replace it, which
// AnswerEFB takes within routeserver.AnswerWait. While an import of the
// tray's or another of the EFB app's runs, it is routeserver.ErrImporting,
// and routeserver.ErrStopping once closed.
func (s *Import) ForEFB(ctx context.Context) (routeserver.Imported, error) {
	var out outcome

	err := s.runForEFB(ctx, func(ctx context.Context) {
		s.log.Printf("simbrief: the EFB app asked for the latest plan")

		out = s.nowFile(ctx, askEFB)
	})
	if err != nil {
		return routeserver.Imported{}, err
	}

	if out.isErr {
		return routeserver.Imported{}, importError(s.efbText(out.text))
	}

	return s.imported(&out), nil
}

// AnswerEFB is the EFB app's answer to the question ask of ForEFB, see
// routeserver.Answerer: replace or not, see answer, with the texts, see
// imported, and the errors of ForEFB.
func (s *Import) AnswerEFB(
	ctx context.Context,
	ask string,
	replace bool,
) (routeserver.Imported, error) {
	var (
		out outcome
		err error
	)

	runErr := s.runForEFB(ctx, func(ctx context.Context) {
		out, err = s.answer(ctx, ask, replace)
	})

	switch {
	case runErr != nil:
		return routeserver.Imported{}, runErr
	case errors.Is(err, routeserver.ErrNoQuestion):
		return routeserver.Imported{}, err
	case err != nil:
		return routeserver.Imported{}, importError(s.efbText(err.Error()))
	}

	return s.imported(&out), nil
}

// SavedOver is the name of the plan imported last into the file at path,
// where SkyDemon saved the route the file held before over it, see
// simbrief.Writer.SavedOver, else "": for the route server.
func (s *Import) SavedOver(path string) string {
	return s.writer.SavedOver(path, RecordFile(s.appDir))
}

// Planned gives the SID and the STAR SimBrief planned for a route of the
// file at path, see simbrief.Writer.Planned: for the route server.
func (s *Import) Planned(path string) func(r *flightplan.Route) simbrief.Procedures {
	return s.writer.Planned(path, RecordFile(s.appDir))
}

// Seated gives the SimBrief plan a route of the file at path has its people
// and its baggage of, see simbrief.Writer.Seated: for the route server.
func (s *Import) Seated(path string) func(r *flightplan.Route) (*simbrief.Plan, bool) {
	return s.writer.Seated(path, RecordFile(s.appDir))
}

// Close imports nothing more, ends the import running, and returns once
// it ended.
func (s *Import) Close() {
	s.mu.Lock()
	s.closed = true

	if s.cancel != nil {
		s.cancel()
	}
	s.mu.Unlock()

	s.work.Close()
	s.seen.flush(s.appDir, s.log)
}

// imported is out, which isn't an error, for the EFB app: of a plan saved,
// the lines of the tray's box, and in brief, without the paths of the user's
// folders, see efbText.
func (s *Import) imported(out *outcome) routeserver.Imported {
	return routeserver.Imported{
		Text: s.efbText(cmp.Or(out.box, out.text)), Brief: s.efbText(out.brief),
		Ask: out.ask, Warns: out.warns, Opens: out.opens,
	}
}

// trayTell is what tells the tray what an import did, see ForTray, in a
// balloon, else through report, warn or ask.
func (s *Import) trayTell(
	report func(text string, isErr bool),
	warn func(text string),
	ask func(text string, answer func(yes, answered bool)),
) func(out outcome) {
	return func(out outcome) {
		b := &balloon.Balloon{Title: importTitle, Text: out.text, Warning: false, Show: nil}

		opens := out.opens && !s.airborne()
		if opens {
			b.Text, b.Show = strings.Replace(out.text, openHint, clickHint, 1), s.Open
		}

		switch {
		case out.isErr:
			report(out.text, true)
		case !out.warns && len(b.Text) < balloon.MaxText:
			if s.reply != nil {
				s.reply(b)
			}
		case opens:
			ask(out.box+openAskText, func(yes, _ bool) { s.answerOpen(yes, report) })
		case out.warns:
			warn(out.box)
		default:
			report(out.box, false)
		}
	}
}

// runForEFB runs run now, within ctx and importWait, as the import that
// runs at a time, see take: routeserver.ErrImporting while another runs,
// routeserver.ErrStopping once closed.
func (s *Import) runForEFB(ctx context.Context, run func(context.Context)) error {
	ctx, cancel := context.WithTimeout(ctx, importWait)
	defer cancel()

	err := s.take(cancel)
	if err != nil {
		return err
	}

	// Also should the import panic, which net/http recovers from: else
	// no other could run until the app restarts.
	defer s.release()

	if !s.work.RunNow(func() { run(ctx) }) {
		return routeserver.ErrStopping
	}

	return nil
}

// importTitle is the title of the balloon of Import latest SimBrief plan
// of the tray.
const importTitle = "SimBrief plan"

// startWith is start, which asks as how says, see nowFile, and tells
// report what it did.
func (s *Import) startWith(how askMode, report func(out outcome)) {
	s.runInBackground(func(ctx context.Context) outcome { return s.nowFile(ctx, how) },
		importing, report)
}

// importing is what an import of the tray's tells while another runs.
func importing() outcome {
	return outcome{text: importingText, box: importingText, warns: false, isErr: false, ask: ""}
}

// runInBackground runs run in the background, within importWait, as the
// import that runs at a time, see take, unless an import of the tray's
// or the EFB app's runs already, which report is told, as busy says, or
// the app is stopping; it tells report what run did, unless the app
// stops meanwhile.
func (s *Import) runInBackground(
	run func(ctx context.Context) outcome,
	busy func() outcome,
	report func(out outcome),
) {
	s.mu.Lock()
	closed, running := s.closed, s.cancel != nil
	s.mu.Unlock()

	switch {
	case closed:
		return
	case running:
		report(busy())

		return
	}

	var out outcome

	s.work.Run(func() (string, bool) {
		out = s.runAlone(run, busy)

		return out.text, out.isErr
	}, func(string, bool) { report(out) })
}

// runAlone is runInBackground's run, within importWait, as the import that
// runs at a time, see take: what to tell, busy's while another runs, none
// for nothing, as the app stops.
func (s *Import) runAlone(run func(ctx context.Context) outcome, busy func() outcome) outcome {
	ctx, cancel := context.WithTimeout(context.Background(), importWait)
	defer cancel()

	err := s.take(cancel)

	switch {
	case errors.Is(err, routeserver.ErrImporting):
		return busy()
	case err != nil:
		return outcome{}
	}

	out := s.runTaken(ctx, run)

	s.mu.Lock()
	closed := s.closed
	s.mu.Unlock()

	// The app is stopping: nobody is told, e.g. of the import ended for
	// it.
	if closed {
		s.log.Printf("simbrief: not shown, stopping: %s", out.text)

		return outcome{}
	}

	return out
}

// runTaken is run, then release, also should it panic.
func (s *Import) runTaken(ctx context.Context, run func(context.Context) outcome) outcome {
	defer s.release()

	return run(ctx)
}

// take claims the import that runs at a time for one of the tray's or
// the EFB app's, ended by cancel: routeserver.ErrImporting while another
// runs, and routeserver.ErrStopping once closed. A look for a new plan
// gives way: it ends it, and waits for that.
func (s *Import) take(cancel context.CancelFunc) error {
	s.mu.Lock()

	switch {
	case s.closed:
		s.mu.Unlock()

		return routeserver.ErrStopping
	case s.cancel != nil:
		s.mu.Unlock()

		return routeserver.ErrImporting
	}

	s.cancel = cancel
	if s.endLook != nil {
		s.endLook()
	}
	s.mu.Unlock()

	s.turn.Lock()

	return nil
}

// release ends what take claimed.
func (s *Import) release() {
	s.turn.Unlock()

	s.mu.Lock()
	defer s.mu.Unlock()

	s.cancel = nil
}

// importError is why an import for the EFB app saved nothing, as the tray
// tells it.
type importError string

func (e importError) Error() string { return string(e) }

// outcome is what an import tells: text, an error with isErr; or, with ask,
// the ID of the question text asks, see ask. box is the text of a plan saved
// for the tray's box, on lines of their own, see saved, brief is text in as
// few words as the EFB app shows, see briefly, kept what they say of the
// pilot's changes, see keepChanges, and urgent those a balloon tells, see
// prepared, warns is whether they start with check's warning, and opens
// whether SkyDemon can open the plan, see canOpen.
type outcome struct {
	text   string
	box    string
	brief  string
	kept   string
	urgent urgent
	warns  bool
	opens  bool
	isErr  bool
	ask    string
}

// nowFile imports, and returns what to tell: where simbrief.FileName
// holds the plan, changed since it was written, it saves nothing, and
// asks whether to replace it, as how says, see keepOrAsk, unless it is
// just a route of before the import again, of which a copy is kept, see
// simbrief.Writer.OldRoute.
func (s *Import) nowFile(ctx context.Context, how askMode) outcome {
	u, userFile, err := User(s.appDir)

	switch {
	case errors.Is(err, ErrNoUserFile):
		s.log.Printf("simbrief: no user in %s", userFile)

		return failed(userErrText(err))
	case errors.Is(err, userfolders.ErrNoAppDir):
		s.log.Printf("simbrief: no user: %v", err)

		return failed(userErrText(err))
	case err != nil:
		s.log.Printf("simbrief: %v", err)

		return failed(userErrText(err))
	}

	dir, text := s.routesDir()
	if text != "" {
		return failed(text)
	}

	s.log.Printf("simbrief: fetching the latest plan of %v", u)

	plan, err := s.latest(ctx, u)
	if err != nil {
		s.log.Printf("simbrief: %v, user in %s", err, userFile)
		s.noteHold(u, err)

		return failed(FetchFailedText(err))
	}

	// Once for each import, to compare with SimBrief's plan.
	s.log.Printf("simbrief: plan %s as read: %s", cmp.Or(plan.ID, "-"), cmp.Or(plan.Read, "-"))

	// A route of before the import, saved over the plan, is no change of
	// the pilot's to ask about where a copy of it is kept.
	record := RecordFile(s.appDir)
	if simbrief.Edited(dir, record, plan) {
		older, kept := s.writer.OldRoute(dir, record)
		if !kept {
			return s.keepOrAsk(plan, u, older, how)
		}

		s.log.Printf("simbrief: plan %s %s replaces the older route saved over it in %s, of "+
			"which a copy is kept", cmp.Or(plan.ID, "-"), plan.Name(), simbrief.FileName)
	}

	out := s.save(ctx, dir, plan)
	if !out.isErr {
		s.noteSeen(plan, u, true)
	}

	return out
}

// failed is the outcome of an import that failed, as text says.
func failed(text string) outcome {
	return outcome{text: text, box: "", warns: false, isErr: true, ask: ""}
}

// routesDir is SkyDemon's Routes folder, or, without it, what an import
// tells: "" for none.
func (s *Import) routesDir() (string, string) {
	dir, err := s.routesFolder()
	if err != nil {
		s.log.Printf("simbrief: SkyDemon's Routes folder: %v", err)

		if routesUnreadable(dir, err) {
			return "", "SkyDemon's Routes folder can't be read: " + prose.FullStop(err)
		}

		return "", "SkyDemon's Routes folder isn't there: " + prose.FullStop(err) +
			" Save a route in SkyDemon once, or set the Routes folder in Settings… " +
			"in the tray menu and restart SkyDemonConnect."
	}

	return dir, ""
}

// routesFolder is SkyDemon's Routes folder, with why it can't be used.
func (s *Import) routesFolder() (string, error) {
	dir, err := s.routes()
	if err == nil {
		err = fileio.IsFolder(dir)
	}

	return dir, err
}

// save writes plan into SkyDemon's routes folder dir, as
// simbrief.FileName, for its aircraft in SkyDemon, with the cruise profile
// of the pilot's newest route with it, looked for within ctx, else the
// one closest to SimBrief's, SimBrief's fuel and payload, see
// simbrief.Loads, and its alternate, and returns what to tell: the plan
// and the file, the SID and STAR left out, the changes of altitude, the
// cruise profile, the fuel and payload, and the alternate; or why it
// saved nothing. The pilot's changes it replaces are kept first, see
// keepChanges, which it tells too: right before, not before the cruise
// profile is looked for, as the pilot may save the route meanwhile.
func (s *Import) save(ctx context.Context, dir string, plan *simbrief.Plan) outcome {
	p := s.prepare(ctx, dir, plan)

	kept, err := s.keepChanges(dir)
	if err != nil {
		return failed(s.keptFailedText(err, dir))
	}

	out := s.write(dir, plan, &p)
	if out.isErr {
		return out
	}

	if kept != "" {
		out.kept = fmt.Sprintf(keptCopyText, kept)
		out.text += out.kept
		out.box += "\n" + strings.TrimSpace(out.kept)
	}

	out.brief = s.briefly(plan, out.kept, p.toCheck)

	s.saves.Add(1)

	// One asked before is of a plan no longer in the file.
	s.mu.Lock()
	s.question = nil
	s.mu.Unlock()

	return out
}

// prepared is what save writes a plan with, see prepare: the aircraft in
// SkyDemon, nil for none, the notes, each with a space before it or "", and
// the aircraft as the log names it; urgent are urgentNotes', toCheck the
// notes that ask the pilot to look or to do something, see briefly, and
// values, for the log, what simbrief.Compare compared.
type prepared struct {
	ref              *flightplan.Aircraft
	notes, toCheck   []string
	urgent           urgent
	aircraft, values string
}

// prepare is what save writes plan into dir with, the cruise profile
// looked for within ctx, see save; it writes nothing.
func (s *Import) prepare(ctx context.Context, dir string, plan *simbrief.Plan) prepared {
	aircraftDir := flightplan.AircraftFolder(dir)

	matched, found, err := simbrief.Match(os.DirFS(aircraftDir), plan.Registration,
		plan.AircraftType)
	if err != nil {
		s.log.Printf("simbrief: aircraft: %s", prose.OneLineErr(err))
	}

	var (
		ref    *flightplan.Aircraft
		values string
	)

	unread := err != nil
	urgents := urgentNotes(plan, nil, "", "", "")
	notes := []string{noAircraftText}
	toCheck := notes
	aircraft := "no aircraft of its registration in " + aircraftDir + noneOfType(plan, unread)

	if found {
		if weights := matched.PickWeight(plan); weights != "" {
			s.log.Printf("simbrief: %s", weights)
		}

		s.pickNewest(ctx, dir, &matched)

		a := &matched.Aircraft
		match := matchText(plan, &matched, unread)
		compared, both := simbrief.Compare(plan, a)

		ref, notes, values = a, []string{match, compared}, both
		if cruise := simbrief.PickCruise(plan, a, s.newestCruise(ctx, dir, a)); cruise != "" {
			notes = append(notes, " "+cruise)
		}

		loads, text := simbrief.Loads(plan, a)
		// As told to pick or to check it, the aircraft may be the one to change.
		guessed := compared != "" || strings.HasSuffix(match, pickYoursText)
		over := simbrief.Overweight(plan, a, loads, guessed)
		notes = append(notes, text, over)
		toCheck = []string{checkedText(match), compared, simbrief.LoadsToCheck(plan, a), over}
		urgents = urgentNotes(plan, &matched, match, compared, over)

		if note := simbrief.PlannedFuelNote(loads); note != "" {
			s.log.Printf("simbrief: the route's weight and balance: %s", note)
		}

		aircraft = fmt.Sprintf("aircraft %q", prose.OneLineAll(a.Name))
		if r := prose.OneLineAll(a.Registration); r != "" {
			aircraft += " (" + r + ")"
		}

		aircraft += matchedLog(plan, &matched, unread)
	}

	notes = slices.Concat(wayNotes(plan), notes, []string{alternateText(plan)})

	return prepared{
		ref: ref, notes: notes, toCheck: append(toCheck, wayToCheck(plan)...),
		aircraft: aircraft, urgent: urgents, values: values,
	}
}

// checkedText is match, matchText's, where it asks to pick another
// aircraft, else "".
func checkedText(match string) string {
	if strings.HasSuffix(match, pickYoursText) {
		return match
	}

	return ""
}

// wayToCheck are the notes on plan's way that ask the pilot to look, see
// prepared: that its changes of altitude or its alternate are left out.
func wayToCheck(plan *simbrief.Plan) []string {
	var notes []string
	if plan.StepsErr != nil {
		notes = append(notes, stepsLeftText)
	}

	if plan.Alternate == nil {
		notes = append(notes, alternateText(plan))
	}

	return notes
}

// wayNotes tell what of plan's way isn't in the route, or is, each with a
// space before it, "" for nothing: its SID and STAR, how much longer they
// make it, and its changes of altitude.
func wayNotes(plan *simbrief.Plan) []string {
	notes := []string{proceduresText(plan), plan.WayText(), plan.StepsText()}
	for i, note := range notes {
		if note != "" {
			notes[i] = " " + note
		}
	}

	return notes
}

// proceduresText is the note of plan's SID and STAR, "" for none.
func proceduresText(plan *simbrief.Plan) string {
	text := plan.Procedures.String()
	if text == "" {
		return ""
	}

	return text + "."
}

// matchedLog is what the log adds to the aircraft matched for plan,
// of how it was picked, see simbrief.Match, with files of aircraft
// unread or not: "" for the only one of the registration, but one of
// another type, see otherType, else e.g. ", C182 as the plan's, of 2 with
// D-EXXA", ", the first by its file's name of 2 of type C182, of 3 with
// D-EXXA", or ", T182 like the plan's C182, of 2 with D-EXXA".
func matchedLog(plan *simbrief.Plan, matched *simbrief.Matched, unread bool) string {
	with, which := prose.OneLineAll(matched.Registration), whichLog(matched)

	switch {
	case matched.Registered == 0:
		return ", the only " + plan.AircraftType + ", " + noneWith(plan)
	case otherType(plan, matched):
		return fmt.Sprintf(", of type %s, not the plan's %s", simbrief.TypeOf(&matched.Aircraft),
			plan.AircraftType)
	case matched.Registered == 1:
		return ""
	case matched.ByType && matched.OfType > 1:
		return fmt.Sprintf(", %s of %d of type %s, of %d with %s", which, matched.OfType,
			plan.AircraftType, matched.Registered, with)
	case matched.ByType:
		return fmt.Sprintf(", %s as the plan's, of %d with %s", plan.AircraftType,
			matched.Registered, with)
	case matched.ByModel:
		return fmt.Sprintf(", %s like the plan's %s, of %d with %s", likeWhat(&matched.Aircraft,
			plan.AircraftType), plan.AircraftType, matched.Registered, with)
	}

	return fmt.Sprintf(", %s of %d with %s, %s", which, matched.Registered, with,
		noType(plan, unread))
}

// whichLog is which of those that match alike matched is, for matchedLog,
// see alikeText.
func whichLog(matched *simbrief.Matched) string {
	which := "the first by its file's name"

	switch {
	case len(matched.Alike) == 1:
		which = "the only one"
	case matched.Newest:
		which = "the newest route's"
	}

	if matched.ByWeight {
		which += " whose maximum takeoff weight fits,"
	}

	return which
}

// likeWhat is what of a is of the model of the type typ, see
// simbrief.SameModel: its type, e.g. T182, else its name, e.g. named
// "Cessna T182T".
func likeWhat(a *flightplan.Aircraft, typ string) string {
	if t := simbrief.TypeOf(a); simbrief.SameModel(t, typ) {
		return t
	}

	return fmt.Sprintf("named %q", prose.OneLineAll(a.Name))
}

// noneWith is why no aircraft of plan's registration was picked: none has
// it, e.g. "none with N040SB", or the plan gives none.
func noneWith(plan *simbrief.Plan) string {
	if r := prose.OneLineAll(plan.Registration); r != "" {
		return "none with " + r
	}

	return "the plan gives no registration"
}

// noType is why of several aircraft of plan's registration none was
// picked by its type: none is of it, e.g. "none of type C182", of the
// files read where some were unread, or the plan gives none.
func noType(plan *simbrief.Plan, unread bool) string {
	switch {
	case plan.AircraftType == "":
		return "the plan gives no type"
	case unread:
		return "none of type " + plan.AircraftType + " of the files read"
	}

	return "none of type " + plan.AircraftType
}

// noneOfType is what the log adds to no aircraft of plan's registration
// of its type, with files of aircraft unread or not, see simbrief.Match:
// e.g. ", and none or several of type C182"; "" for a plan without one.
func noneOfType(plan *simbrief.Plan, unread bool) string {
	switch {
	case plan.AircraftType == "":
		return ""
	case unread:
		return ", nor by type " + plan.AircraftType + " alone, as some files couldn't be read"
	}

	return ", and none or several of type " + plan.AircraftType
}

// write writes plan into dir as p says, see save.
func (s *Import) write(dir string, plan *simbrief.Plan, p *prepared) outcome {
	name, notes := simbrief.FileName, p.notes
	err := s.saveFile(dir, plan, p.ref, RecordFile(s.appDir), s.log)

	switch {
	case errors.Is(err, simbrief.ErrNotRecorded):
		// Saved all the same; only counted as the pilot's route.
		s.log.Printf("simbrief: %s: %v", name, err)
	case err != nil:
		s.log.Printf("simbrief: %v", err)

		return failed(s.saveFailedText(err, dir))
	}

	s.log.Printf("simbrief: plan %s %s-%s, %d points at %s, %s, saved as %s;%s%s",
		plan.ID, plan.Origin, plan.Destination, len(plan.Points), plan.Altitudes(), p.aircraft,
		filepath.Join(dir, name), p.values, strings.Join(notes, ""))

	out := s.saved(plan, name, notes)
	out.urgent = p.urgent

	return out
}

// saveFailedText is what to tell of err, why plan couldn't be written
// into SkyDemon's routes folder dir, see write: where Controlled folder
// access may have blocked it, the hint alone, which says how to allow the
// app, within what a balloon holds, see keptFailedText; the log has the
// error, with the temporary file's whole path.
func (s *Import) saveFailedText(err error, dir string) string {
	if hint := s.blockedText(err, dir); hint != "" {
		return saveFailedText + "." + hint
	}

	return saveFailedText + " to SkyDemon's Routes folder: " + prose.FullStop(err)
}

// pickNewest picks of several of SkyDemon's aircraft that match alike the
// one of the newest route in SkyDemon's routes folder dir with one of
// them, see simbrief.NewestAircraft, which the log names, or why it
// couldn't be looked for: matched stays then, as without one.
func (s *Import) pickNewest(ctx context.Context, dir string, matched *simbrief.Matched) {
	if len(matched.Alike) <= 1 {
		return
	}

	i, file, err := simbrief.NewestAircraft(ctx, dir, matched.Alike,
		s.clock().Add(simbrief.ClockSkew))

	switch {
	case err != nil:
		s.log.Printf("simbrief: the aircraft of the newest route: %v", err)
	case i >= 0:
		matched.Aircraft, matched.Newest = matched.Alike[i], true
		s.log.Printf("simbrief: the newest route with one of the %d aircraft, %s, has %q",
			len(matched.Alike), file, simbrief.AircraftName(&matched.Aircraft))
	}
}

// newestCruise is the cruise profile of the pilot's newest route in
// SkyDemon's routes folder dir with aircraft a, see simbrief.NewestCruise,
// which the log names, or why it couldn't be looked for.
func (s *Import) newestCruise(
	ctx context.Context,
	dir string,
	a *flightplan.Aircraft,
) simbrief.RouteCruise {
	newest, err := simbrief.NewestCruise(ctx, dir, RecordFile(s.appDir), a,
		s.clock().Add(simbrief.ClockSkew))

	switch {
	case err != nil:
		s.log.Printf("simbrief: the cruise profile of the newest route: %v", err)
	case newest.Profile != "":
		s.log.Printf("simbrief: the newest route with that aircraft, %s, names cruise profile %q",
			newest.File, newest.Profile)
	}

	return newest
}

// keepChanges keeps the pilot's changes to simbrief.FileName in SkyDemon's
// routes folder dir, before a newer plan replaces it, see
// simbrief.Writer.KeepChanges, and returns the copy's name, logged, "" for none;
// the error is why it couldn't, which keeps the file from being replaced.
// A copy not recorded, logged, is kept all the same.
func (s *Import) keepChanges(dir string) (string, error) {
	kept, err := s.keepFile(dir, RecordFile(s.appDir))

	switch {
	case errors.Is(err, simbrief.ErrNotRecorded):
		s.log.Printf("simbrief: %s: %v", kept, err)
	case err != nil:
		s.log.Printf("simbrief: couldn't keep the changes to %s, so it isn't replaced: %v",
			simbrief.FileName, err)

		return "", err
	case kept == "":
		return "", nil
	}

	s.log.Printf("simbrief: %s, changed since it was written, kept as %s before it is replaced",
		simbrief.FileName, kept)

	return kept, nil
}

// keptFailedText is what to tell of err, why the pilot's changes to
// simbrief.FileName in dir couldn't be kept, see keepChanges, which saved
// nothing: where Controlled folder access may have blocked it, the hint
// alone, which says how to allow the app; the log has the error.
func (s *Import) keptFailedText(err error, dir string) string {
	if hint := s.blockedText(err, dir); hint != "" {
		return keptFailedText + "." + hint
	}

	return keptFailedText + notSavedText + prose.FullStop(err)
}

// blockedText is userfolders.BlockedText of err, of a read or a write in
// SkyDemon's routes folder dir: none of simbrief.ErrRecord, whose file
// isn't there, but in the app's folder, which Controlled folder access
// leaves alone.
func (s *Import) blockedText(err error, dir string) string {
	if errors.Is(err, simbrief.ErrRecord) {
		return ""
	}

	return userfolders.BlockedText(err, dir, s.docs)
}

// routesUnreadable reports whether err, of SkyDemon's Routes folder dir,
// "" while it isn't known, e.g. without a Documents folder, is of one
// that is there, but can't be read, e.g. denied, or is a file: not one
// that isn't there, which saving a route in SkyDemon makes.
func routesUnreadable(dir string, err error) bool {
	return dir != "" && err != nil && !errors.Is(err, fs.ErrNotExist)
}
