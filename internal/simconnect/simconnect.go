// Package simconnect reads the user aircraft from Microsoft Flight Simulator
// 2024 through the native SimConnect.dll, without cgo.
package simconnect

import (
	"bytes"
	"errors"
	"fmt"
	"io/fs"
	"math"
	"strings"
	"syscall"

	"github.com/saschagrunert/skydemon-connect/internal/position"
	"github.com/saschagrunert/skydemon-connect/internal/simfixes"
)

// Handlers receive what happens on the connection. All are called from the
// connection goroutine and must not block. Those that say what nil does
// may be nil; the others must be set.
type Handlers struct {
	// Update receives every sim frame's aircraft state.
	Update func(position.Sample)
	// Traffic receives the other aircraft within 30 NM each time the
	// answer for aircraft or for helicopters is complete, both asked for
	// once a second, so about twice a second, and nil when the session
	// ends or is no longer live. Nil: no traffic is asked for.
	Traffic func([]position.Traffic)
	// TrafficWanted reports whether to ask for traffic; it is called
	// often. While it says no, nothing is asked for, as while not live,
	// and Traffic gets nil if it had traffic. The traffic stays defined
	// in the session, so that after a yes it is asked for at once,
	// without a new session. Nil: always.
	TrafficWanted func() bool
	// Airports receives the airports of the sim's world, once a session,
	// some seconds after it connected. Nil: they aren't asked for.
	Airports func([]position.Airport)
	// Fixes receives the waypoints, VORs or NDBs of the sim's world, the
	// list of each kind once a session, as Airports. Nil: they aren't
	// asked for.
	Fixes func(kind simfixes.Kind, fixes []simfixes.Fix)
	// Connected is called with each change of whether a session is
	// connected to MSFS, in a flight or not, so that the UI can tell "MSFS
	// not running" from "in its menu". It starts as false.
	Connected func(connected bool)
	// Live is called with each change of whether the sim is live:
	// connected and, as its Sim event reports, in a flight rather than in
	// a menu or loading. It starts as false, so the first call is
	// Live(true). An active pause (the Pause key) is expected to stay live.
	Live func(live bool)
	// Paused is called with each Pause_EX1 event with whether the sim is
	// paused, the active pause too, see pausedFlags, and with true right
	// after each Live(true) while it is: going live, the pause is told
	// anew. A session's end, see Connected, ends its pause. Nil: not told.
	Paused func(paused bool)
	// Ended is called when a session that had connected ends: the sim
	// closed or crashed.
	Ended func()
	// Failed is called with a problem the user must fix, such as a
	// missing SimConnect.dll, in words for the tray, and with nil once it
	// is solved. Connecting is retried meanwhile.
	Failed func(err error)
	// Unreachable reports whether MSFS runs where this process can't
	// reach it: as administrator, this process not. Asked as a session
	// ends that didn't connect, it makes Failed tell errAdmin, until a
	// session connects or it no longer tells so. Nil: never.
	Unreachable func() bool
}

// errAdmin is what Failed tells while MSFS runs as administrator, as
// Handlers.Unreachable tells, which a copy started by hand doesn't, but
// the copy MSFS starts does.
var errAdmin = errors.New("MSFS runs as administrator: tick Start with MSFS and restart MSFS")

// What the user is told about a SimConnect.dll that can't be used. The
// details, such as the path and the Windows error, go to the log. Each
// fits the tray tooltip, with its "SkyDemonConnect\nError: " prefix.
var (
	errNotFound = errors.New(
		"SimConnect.dll not found: keep it next to SkyDemonConnect.exe, as in the zip")
	errVCRuntime = errors.New("SimConnect.dll can't be loaded: " +
		"install the Microsoft Visual C++ runtime (vc_redist.x64.exe)")
	errNot64Bit = errors.New("SimConnect.dll is not the 64-bit one from the MSFS 2024 SDK")
	errBlocked  = errors.New("SimConnect.dll blocked, e.g. by Smart App Control: " +
		"see Help in the tray menu (Windows warnings)")
	errCantLoad = errors.New("SimConnect.dll can't be loaded, see the log")
	errOldDLL   = errors.New("SimConnect.dll lacks functions: use the one from the MSFS 2024 SDK")
	// errUnsafeDLL is a DLL that another user of the PC may change, see
	// dllCheck.
	errUnsafeDLL = errors.New("SimConnect.dll's folder isn't yours alone: " +
		"move the app, see Help in the tray menu (Where to put it)")
	// errWhereNot is a check that couldn't tell where the DLL held is,
	// e.g. a link out of its folder: not loaded, as errCantLoad tells, as
	// moving SkyDemonConnect may not help.
	errWhereNot = errors.New("not told where it is")
)

// Windows error codes of LoadLibraryEx.
const (
	errModNotFound  = 126 // a DLL it imports, e.g. the VC++ runtime, is missing
	errBadExeFormat = 193 // not a 64-bit DLL
	// ERROR_INVALID_IMAGE_HASH: code integrity refused its signature;
	// ERROR_ACCESS_DISABLED_BY_POLICY: a software restriction policy or
	// AppLocker; ERROR_SYSTEM_INTEGRITY_POLICY_VIOLATION: App Control,
	// which Smart App Control is.
	errInvalidImageHash = 577
	errDisabledByPolicy = 1260
	errIntegrityPolicy  = 4551
)

// setupError is a problem the user must fix: user is what they are told,
// detail what the log says.
type setupError struct {
	user, detail error
}

func (e *setupError) Error() string { return e.detail.Error() }

func (e *setupError) Unwrap() error { return e.detail }

// loadFailure turns a LoadLibraryEx error into what the user is told.
func loadFailure(err error) error {
	switch {
	case errors.Is(err, syscall.Errno(errModNotFound)):
		return errVCRuntime
	case errors.Is(err, syscall.Errno(errBadExeFormat)):
		return errNot64Bit
	case errors.Is(err, syscall.Errno(errIntegrityPolicy)),
		errors.Is(err, syscall.Errno(errDisabledByPolicy)),
		errors.Is(err, syscall.Errno(errInvalidImageHash)):
		return errBlocked
	}

	return errCantLoad
}

// dllSteps are the steps of loadFirst, the system's or a test's: hold
// opens the DLL at path, and its folder, so that no one may change,
// move or delete them until release lets go of them, held; an error
// that is fs.ErrNotExist without the DLL, and exists tells whether
// there is one after another error. check, unless nil, checks them
// held, see dllCheck; load loads the DLL at path, held, and keeps it.
type dllSteps[H any] struct {
	hold    func(path string) (H, error)
	check   func(path string, held H) error
	load    func(path string) error
	release func(held H)
	// exists reports whether there is a file at path, as os.Stat finds.
	exists func(path string) bool
}

// loadFirst loads the first of candidates that exists, held, once
// check, unless nil, passed it: no other file can be put in its place
// between the check and the load. That one is final: when it fails to
// load, its error is returned, and no later candidate is tried. A DLL
// next to the exe, as the zip ships it, is then never swapped for an
// SDK folder's, which may be one other users of the PC can write to,
// e.g. C:\MSFS 2024 SDK.
func loadFirst[H any](candidates []string, s dllSteps[H]) error {
	for _, p := range candidates {
		held, err := s.hold(p)

		switch {
		case errors.Is(err, fs.ErrNotExist):
			continue
		case err != nil && !s.exists(p):
			// E.g. an SDK folder on a drive gone, or one this user can't
			// read: as no DLL, the next is tried. One there that can't be
			// opened is final, as one that can't be loaded.
			continue
		case err != nil:
			return &setupError{user: loadFailure(err), detail: fmt.Errorf("open %s: %w", p, err)}
		}

		err = loadHeld(p, held, s)
		s.release(held)

		return err
	}

	looked := "no candidate paths"
	if len(candidates) > 0 {
		looked = "looked in " + strings.Join(candidates, ", ")
	}

	return &setupError{
		user:   errNotFound,
		detail: fmt.Errorf("%w; %s", errNotFound, looked),
	}
}

// loadHeld checks and loads the DLL at path, held, see loadFirst.
func loadHeld[H any](path string, held H, s dllSteps[H]) error {
	if s.check != nil {
		err := s.check(path, held)
		if err != nil {
			user := errUnsafeDLL
			if errors.Is(err, errWhereNot) {
				user = errCantLoad
			}

			return &setupError{user: user, detail: err}
		}
	}

	err := s.load(path)
	if err != nil {
		return &setupError{user: loadFailure(err), detail: fmt.Errorf("load %s: %w", path, err)}
	}

	return nil
}

// hresultError is a failed HRESULT, as SimConnect's functions return.
type hresultError uint32

// errNoSim is E_FAIL, which SimConnect_Open returns while MSFS isn't
// running.
const errNoSim hresultError = 0x80004005

// hresultFailure is an HRESULT's sign bit, set for failures.
const hresultFailure = 1 << 31

func (e hresultError) Error() string { return fmt.Sprintf("HRESULT 0x%08X", uint32(e)) }

// hr turns an HRESULT, a 32-bit value returned through a uintptr, into an
// error.
func hr(r uintptr) error {
	code := uint32(r & math.MaxUint32)
	if code&hresultFailure != 0 {
		return hresultError(code)
	}

	return nil
}

const (
	unitDegrees       = "degrees"
	unitFeetPerSecond = "feet per second"
)

// cString is a fixed-size string field of SimConnect: up to its first NUL,
// without spaces around it.
func cString(raw []byte) string {
	if i := bytes.IndexByte(raw, 0); i >= 0 {
		raw = raw[:i]
	}

	return strings.TrimSpace(string(raw))
}

// simVar is one simulation variable of a data definition. A variable
// without a unit, as a string, has unit "".
type simVar struct {
	name, unit string
	datatype   uint32
}

// float64Var is a simVar read as a float64.
func float64Var(name, unit string) simVar { return simVar{name, unit, datatypeFloat64} }

// simVars returns the data definition; its order is the layout of the
// data block SimConnect returns, indexed by the var* constants.
func simVars() [numVars]simVar {
	return [numVars]simVar{
		varLat:      float64Var("PLANE LATITUDE", unitDegrees),
		varLon:      float64Var("PLANE LONGITUDE", unitDegrees),
		varAlt:      float64Var("PLANE ALTITUDE", "meters"),
		varGS:       float64Var("GROUND VELOCITY", "knots"),
		varVelEast:  float64Var("VELOCITY WORLD X", unitFeetPerSecond),
		varVelNorth: float64Var("VELOCITY WORLD Z", unitFeetPerSecond),
		varHeading:  float64Var("PLANE HEADING DEGREES TRUE", unitDegrees),
		varPitch:    float64Var("PLANE PITCH DEGREES", unitDegrees), // MSFS: nose down positive
		varBank:     float64Var("PLANE BANK DEGREES", unitDegrees),  // MSFS: left bank positive
		varOnGround: float64Var("SIM ON GROUND", "bool"),
		varSimRate:  float64Var("SIMULATION RATE", "number"),
		varVS:       float64Var("VERTICAL SPEED", "feet per minute"),
		// Last, so that a block without it, as the sim gives it once it
		// rejected it, is still read, see dispatcher.data.
		varPressureAlt: float64Var(pressureAltName, unitFeet),
	}
}

// pressureAltName is the variable of the pressure altitude, which GDL90
// sends; unitFeet its unit. UNCONFIRMED: that MSFS 2024 gives it, for the
// user's aircraft and for the traffic alike, as an altimeter set to
// 29.92 inHg reads it.
const (
	pressureAltName = "PRESSURE ALTITUDE"
	unitFeet        = "feet"
)

const (
	varLat = iota
	varLon
	varAlt
	varGS
	varVelEast
	varVelNorth
	varHeading
	varPitch
	varBank
	varOnGround
	varSimRate
	varVS
	varPressureAlt

	numVars
)

// toSample converts the raw sim variables to a Sample in output
// conventions (pitch up and roll right positive); a pressure altitude
// that isn't one, see pressureOffset, e.g. NaN for one the sim rejected,
// is none.
func toSample(v *[numVars]float64) position.Sample {
	speed, heading, track := motion(v[varVelEast], v[varVelNorth], v[varGS], v[varHeading])

	return position.Sample{
		Lat:              v[varLat],
		Lon:              v[varLon],
		AltM:             v[varAlt],
		GSKnots:          speed,
		TrackTrue:        track,
		HeadingTrue:      heading,
		Pitch:            -v[varPitch],
		Roll:             -v[varBank],
		OnGround:         v[varOnGround] != 0,
		PressureOffsetFt: pressureOffset(v[varPressureAlt], v[varAlt]),
		SimRate:          v[varSimRate],
		VSFpm:            v[varVS],
	}
}

// motion is the ground speed, the true heading and the true track of an
// aircraft from its world east and north velocities, its GROUND VELOCITY
// gs and its PLANE HEADING DEGREES TRUE hdg: the speed never negative,
// as GROUND VELOCITY can come out a hair below zero when standing, the
// heading normalised, and the track as trackFromVelocity has it.
func motion(east, north, gs, hdg float64) (float64, float64, float64) {
	speed, heading := math.Abs(gs), position.Norm360(hdg)

	return speed, heading, trackFromVelocity(east, north, speed, heading)
}

// maxPressureOffsetFt is the most a pressure altitude is taken to differ
// from the altitude MSL: about 4,000 ft at the lowest sea-level pressure
// ever measured, 870 hPa, and some 10% of the altitude in air much warmer
// or colder than the standard atmosphere.
const maxPressureOffsetFt = 6000

// pressureOffset is how far pressureFt, the PRESSURE ALTITUDE told of an
// aircraft altM metres MSL, is above that, see
// position.Sample.PressureOffsetFt: 0, none, where it isn't a number, as
// for a variable the sim rejected, where it is 0 exactly, which
// SimConnect gives for a variable it doesn't compute for an object,
// UNCONFIRMED for this one and AI aircraft, and where it is further off
// than maxPressureOffsetFt.
func pressureOffset(pressureFt, altM float64) float32 {
	offset := pressureFt - altM/position.FeetToMeters
	if !position.Finite(offset) || pressureFt == 0 || math.Abs(offset) > maxPressureOffsetFt {
		return 0
	}

	return float32(offset)
}

// trackFromVelocity returns the true ground track in degrees from the world
// east and north velocity components. Below about 2 kt the track is noise,
// so headingTrue is returned instead.
func trackFromVelocity(east, north, gsKnots, headingTrue float64) float64 {
	if gsKnots < position.MinTrackKnots {
		return position.Norm360(headingTrue)
	}

	return position.Norm360(math.Atan2(east, north) * position.DegPerRad)
}
