# The cockpit set-up

At the route's start SkyDemonConnect sets up the cockpit for the route
you last saved in SkyDemon on this PC: the fuel and payload, the radios,
the heading bug and courses, the altimeter and the autopilot's altitude.
It does so once a flight, so that what you set after it stays. In
flight, before the destination, it also puts the destination's
frequencies on the COM radios' standby. One [switch](#the-switch) in the
EFB app turns all of it off.

How the route gets to the avionics is in
[SkyDemon routes](routes.md#how-the-route-gets-there), the pilot log and
loading fuel and payload by hand in [The EFB app](efb.md). See also the
[README](../README.md) and the [reference](reference.md).

- [What it sets](#what-it-sets): all of it in a table
- [When it sets up](#when-it-sets-up):
  [the plugin or the EFB app](#the-plugin-or-the-efb-app),
  [once a flight](#once-a-flight-at-the-routes-start),
  [the switch](#the-switch),
  [waiting for the avionics' power](#waiting-for-the-avionics-power),
  [while a route waits](#while-a-route-waits),
  [a restarted flight](#a-restarted-flight)
- [Fuel and payload](#fuel-and-payload), with
  [the fuel totalizer](#the-fuel-totalizer)
- [COM radios](#com-radios): [COM1](#com1-whom-you-call-first),
  [its standby](#com1s-standby-whom-you-call-next),
  [COM2](#com2-the-atis-or-guard) and
  [the receive](#the-receive-of-both-radios)
- [NAV and ADF](#nav-and-adf)
- [Heading and course](#heading-and-course)
- [Altimeter](#altimeter)
- [The autopilot's altitude](#the-autopilots-altitude)
- [What the MFD and the EFB app say](#what-the-mfd-and-the-efb-app-say)
- [Read back and set again](#read-back-and-set-again): what the aircraft
  doesn't take or puts back
- [Saved again in SkyDemon](#saved-again-in-skydemon)
- [Anew with a tap](#anew-with-a-tap)
- [A turnaround](#a-turnaround)
- [Without a route](#without-a-route)
- [Arrival presets](#arrival-presets)

## What it sets

| What                                                                            | Set to                                                                                              | Not set                                                                                                                                                                          |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Fuel and payload](#fuel-and-payload)                                           | the route's                                                                                         | with an engine running or the parking brake off, or where you changed them [since the app loaded them](#fuel-and-payload-you-changed); the fuel alone where its unit isn't known |
| [Fuel totalizer](#the-fuel-totalizer) of the G1000, the G3000 and the G3X Touch | the fuel on board                                                                                   | where the fuel wasn't loaded or taken                                                                                                                                            |
| [COM1](#com1-whom-you-call-first), active                                       | the first you call at the departure: its Delivery, else Apron, Ground, Tower, CTAF, Unicom or Radio | without any of these in MSFS's data                                                                                                                                              |
| [COM1, standby](#com1s-standby-whom-you-call-next)                              | the next you call, e.g. its Ground, its Tower or its FIS                                            | without a next one                                                                                                                                                               |
| [COM2](#com2-the-atis-or-guard), active                                         | the departure ATIS, else another ATIS, else guard, 121.500                                          | only without a COM2                                                                                                                                                              |
| [COM2, standby](#com2-the-atis-or-guard)                                        | another ATIS, else guard                                                                            | without any ATIS                                                                                                                                                                 |
| [Receive](#the-receive-of-both-radios) of COM1 and COM2                         | on                                                                                                  | never turned off                                                                                                                                                                 |
| [NAV1](#nav-and-adf)                                                            | active the route's first VOR, standby its second                                                    | without that VOR                                                                                                                                                                 |
| [NAV2](#nav-and-adf)                                                            | active the route's second VOR, standby its third                                                    | without that VOR                                                                                                                                                                 |
| [ADF](#nav-and-adf), standby                                                    | the route's first NDB                                                                               | without an NDB                                                                                                                                                                   |
| [Heading bug](#heading-and-course)                                              | the first leg's magnetic course                                                                     | without an autopilot                                                                                                                                                             |
| [Course](#heading-and-course) of NAV1 and NAV2                                  | the course to the VOR on its active, else the first leg's                                           | without a NAV radio                                                                                                                                                              |
| [Altimeter](#altimeter)                                                         | the QNH, rounded down                                                                               | with a pressure below 900 or above 1100 hPa                                                                                                                                      |
| [Autopilot's altitude](#the-autopilots-altitude)                                | VFR: the first leg's altitude; IFR: the route's filed level                                         | while an altitude hold is engaged, without an autopilot, or for a route without an altitude                                                                                      |
| [COM standby for the arrival](#arrival-presets), in flight                      | COM1 the destination's Approach, else Tower, CTAF, Unicom, Radio or FIS; COM2 its ATIS              | what is tuned already, and all of it on a circuit                                                                                                                                |

What isn't set stays as it is. A radio the aircraft lacks is left out,
and so is a frequency MSFS's airport data doesn't have. Where no route
counts for the flight, only the altimeter and the COM radios are set,
see [Without a route](#without-a-route). Where nothing is set at all,
see [When it sets up](#when-it-sets-up); where the aircraft didn't keep
a value, see [Read back and set again](#read-back-and-set-again).

## When it sets up

### The plugin or the EFB app

[At its start](routes.md#at-the-routes-start), the one that loads or
sends the route sets up the cockpit for it, and only that one:

- **The route plugin** of the G1000, the G3000 or the G3X Touch, as it
  loads the route, by itself or with **LOAD** over another flight plan
  there. The EFB app sets up nothing then.
- **The EFB app**, as it sends the route by itself to
  [other avionics](avionics.md#other-avionics). It also sets up a route
  the plugin failed to load for good, which you send with **Send to
  avionics**.

A route loaded or sent while MSFS hasn't found all its points yet, e.g.
as it still loads its data, is loaded or sent again once it has: that
sets up the cockpit, by the VORs and NDB among them. Still not found
then, it sets up without them.

### Once a flight, at the route's start

The cockpit is set up once a flight, on the ground at the route's start,
before the aircraft has flown and while it doesn't taxi. It is never set
up in the air or elsewhere, so not for a route saved during the flight
away from its start, also when loaded with **LOAD** or **Send to
avionics**.

After it, nothing is set again until the next flight, so that what you
set since stays, e.g. a clearance, also when the route is loaded or sent
again, or another route comes. The exceptions:

- [a value the aircraft didn't keep](#read-back-and-set-again), within
  about 70 seconds after the set-up;
- the same route [saved again in SkyDemon](#saved-again-in-skydemon)
  before the flight: what it changed;
- a tap on **Send to avionics** or **Send again**, which sets up all of
  it [anew](#anew-with-a-tap);
- [a turnaround](#a-turnaround) after a landing, which sets up the next
  route;
- a [move on the ground](efb.md#moved-on-the-ground), e.g. with MSFS's
  airport selection, which sets up the new place;
- the [arrival presets](#arrival-presets) in flight, the COM radios'
  standby only.

**It sets over what the aircraft held:** each value is set, and the fuel
and payload loaded, whatever the aircraft held before. This goes also
for a value you set before the set-up, e.g. while it waited for the
switch, the start or the end of a taxi, or in a flight started with the
avionics on. In the seconds after the avionics' power came, the aircraft
changes values itself as it boots, e.g. a GTN restoring its frequencies,
the altimeter its setting, or the fuel and payload restored as the
flight starts, which can't be told from yours. Only what you set after
the set-up stays. The one exception is fuel and payload you changed
after you used **Load** before the set-up, see
[Fuel and payload you changed](#fuel-and-payload-you-changed).

### The switch

The button **Cockpit set-up: on** in the EFB app's **Tools**, at the
page's end, turns all of it off, and on again. The line of the Tools
tells it also while they are closed, e.g. `Tools · Cockpit set-up: on`.
It is on by default.

SkyDemonConnect keeps it, also across its starts, in
`%LOCALAPPDATA%\SkyDemonConnect\cockpit-setup.txt`, and tells it to the
route plugin and the EFB app alike.

### Waiting for the avionics' power

Cold and dark, or with the avionics turned on just as the flight
started, the set-up waits for the avionics' power. Once they had power
for 5 seconds, as the radios may restore frequencies of their own as
they boot, it sets up the cockpit, if the aircraft is still on the
ground at the start, and stopped or slower than 5 kt.

<details>
<summary>What counts as power, and how to see it</summary>

The avionics have power once one of these is so:

- their bus has 10 V or more;
- the avionics circuit is on;
- the main bus has 10 V with the avionics master switch on, for an
  aircraft whose own electrical system fills neither of the two above,
  as neither had power in this flight yet.

While it waits, it tells what MSFS's power signals say, also those it
doesn't count, e.g.
`Power: avionics bus 0 V, avionics circuit off, main bus 24 V, avionics master off, general panel on`:
the general panel has power with the battery alone. A voltage is told
anew only as it reaches 1 V or 10 V, or falls below. Still waiting after
30 seconds, it adds them as MSFS has them, e.g.
`Power after 30 s: ELECTRICAL AVIONICS BUS VOLTAGE 0 V, …`.

</details>

### While a route waits

The route waits while the [switch](#the-switch) is off, while the
aircraft taxies, and while it isn't at the start yet, e.g. as MSFS still
places it there as the flight starts. It is set up as that ends, e.g. at
once as you turn the switch on, but never once the aircraft has flown,
until a turnaround.

<details>
<summary>When a waiting route is forgotten</summary>

- A route waiting is forgotten while it isn't the newest, e.g. as
  another is saved, or while SkyDemonConnect answers without a route or
  doesn't answer. It waits again once it is the newest again, in the
  same flight.
- Once a route plugin loads the routes, the EFB app forgets it for good.
- As the flight is left, e.g. as MSFS reloads it, it is forgotten too:
  the next flight sends the newest route again at its start, which sets
  up then.
- A set-up whose flight is left before it read back what it set says so;
  one that set nothing tries again in that flight.

</details>

### A restarted flight

A flight restarted with MSFS's **Restart flight**, which passes no menu,
counts as a new one, as SkyDemonConnect counts the flights MSFS starts.
The set-up, the pilot log and the arrival presets start over, and the
route is sent and set up again, waiting for the avionics' power, as the
aircraft is reset too. It sets up once a flight, and never by itself
over what you set after it: only a tap sets up anew, see
[Anew with a tap](#anew-with-a-tap).

## Fuel and payload

The route's fuel and payload go into the aircraft as
[Load fuel and payload](efb.md#fuel-and-payload) in the EFB app puts
them in, only with the engines off and the parking brake set.

Fuel in assumed litres, which may be kg, see
[Fuel and payload](efb.md#fuel-and-payload) of the EFB app, isn't
loaded: the payload goes all the same. An aircraft that keeps its own
fuel and payload, e.g. with its own tablet for them, takes none.

Where they weren't loaded, the line of the fuel and payload in the EFB
app says why, e.g. `Not loaded by the cockpit set-up: taxiing`.

### Fuel and payload you changed

They load only where you changed none of them since the app last set up
or loaded them in this flight. Yours stay, also once set back to what
the aircraft held before, e.g.
`Fuel and payload not loaded: you changed them since (fuel 25.0 gal, was 39.7 gal)`.
This matters for a set-up [anew with a tap](#anew-with-a-tap), a route
[saved again](#saved-again-in-skydemon), and a set-up after you used
**Load**.

From its first set-up or load in a flight, the app follows what the
aircraft holds:

- **Not yours:** what the app put in, all of it or only part, and fuel
  the engines burn, also fuel gone with the engines off as slowly as an
  APU burns it (3 gal a minute of sim time).
- **Yours:** fuel added, fuel gone faster, and payload changed at any
  station, also moved between stations.

After a route plugin's set-up, which leaves the app no record of them,
the app doesn't load them, nor by a tap or a route saved again after it,
until it loads them itself, e.g. with **Load**.

<details>
<summary>Limits, and a load still running</summary>

- A set-up waits for a load still reading back, by **Load**, a load
  again or a set-up before it, up to 12 seconds. Still running then, it
  loads none:
  `the app was loading them just then, so what it put in stays`.
- Fuel taken out while the engines run, also until the app looks again
  after they stop (every 3 seconds, or 30 while SkyDemonConnect doesn't
  answer), or as slowly with them off, counts as burnt.
- Fuel moved between tanks isn't seen.
- What changes during a load's read back, up to about 12 seconds of a
  set-up's and 11 of **Load**'s where the sim is slow to answer, counts
  as the load's.
- Before the app's first set-up or load in a flight nothing is followed,
  and the app restarting forgets it.
- Fuel or payload an aircraft changes on its own counts as yours.

</details>

### The fuel totalizer

Where the G1000, the G3000 or the G3X Touch sets up, it also sets its
fuel totalizer once the fuel was loaded and taken, also where the tanks
held it already. It sets none where the fuel wasn't loaded or taken. The
fuel remaining goes to the fuel on board as the totalizer counts it, and
the fuel used to 0, e.g.
`G1000 fuel totalizer set to 66.0 gal: the fuel on board`:

- **The G1000's** counts all the tanks hold, as it starts at.
- **The G3000's and the G3X Touch's** count the usable fuel, as the
  G3000's FOB SYNC takes it: `…: the usable fuel on board`.
- **The G3000's fuel on board** for its weights, on its Weight and Fuel
  page, is set with it, as the FOB SYNC of its Weight and Balance page
  sets it: the usable gallons at 6.7 lb each,
  `G3000 fuel totalizer and fuel on board set to …`.

Without this, the G1000's would take fuel a load took out for fuel used
and count none it put in, and the others' would start at none.

#### The totalizer after refuelling

The plugin of the G1000, the G3000 or the G3X Touch also sets the
totalizer the same way by itself:

- **On the ground with every engine off,** a few seconds after the fuel
  on board changed by more than 0.2 gal, once it stops changing: after a
  fuel truck, MSFS's fuel menu, or the EFB app's **Load fuel and
  payload** or its set-up, also for a G3X Touch with another navigator.
  E.g.
  `G1000 fuel totalizer set to 40.0 gal: the fuel on board changed on the ground`,
  in the unit the EFB app shows fuel in, see
  [Fuel and payload](efb.md#fuel-and-payload), and in gallons before a
  route was set up.
- **Once where the totalizer starts at none,** also in the air or with
  an engine running, e.g. at a start on the runway, as no burn counted
  is left to keep: the G3000's and the G3X Touch's as they start,
  `…, as it starts at none`, and the G3000's after each power-on of its
  avionics, which sets its totalizer and fuel on board back to none,
  `…, as the avionics' power came on`.

It never sets them:

- in the air or with an engine running, except at a start at none, as
  above: there the totalizer counts the burn, which stays counted once
  the engines stopped. A flight started anew in the air or with an
  engine running, e.g. one MSFS restarted, keeps the totalizer's figures
  of the flight before until the fuel next changes on the ground;
- for fuel gone as slowly as an APU burns it;
- while the set-up runs, which sets them itself.

Its line shows in SkyDemonConnect's log, and on the EFB app's page in
place of the set-up's line of the totalizer. For a G3X Touch with
another navigator it shows in MSFS's developer console only, as its
plugin asks for no routes.

## COM radios

The frequencies are those of MSFS's data of the airport at the route's
first point. Of several of a kind, e.g. two Towers, the set-up takes the
first in MSFS's data; the log lists them all, see
[Troubleshooting](troubleshooting.md#the-cockpit-set-up-in-the-log).

### COM1: whom you call first

COM1's active frequency goes to the first of these the airport has:

1. its Delivery;
2. its Apron, as at EDDM or EDDB: a Ground that MSFS's data names so,
   e.g. `APRON`, but not also Ground, e.g. `GROUND/APRON`, which is the
   Ground;
3. its Ground;
4. its Tower;
5. at a field without a tower, its CTAF, else its Unicom: the first of
   these that isn't a [FIS](#what-counts-as-a-fis), else the first;
6. its [Radio](#what-counts-as-the-fields-radio), the field's own
   station of the kind FSS.

At an airport with a Tower but neither Delivery nor Ground the MFD says
e.g. `COM TWR/ATIS`. At EDMK it is the Radio,
`COM1 Radio 124.005: EDMK's KEMPTEN, of the sim's airport data`, and
`COM RADIO` on the MFD.

### COM1's standby: whom you call next

COM1's standby goes to the next of the list above on another frequency,
e.g. Ground after Delivery, the Tower after Ground. After those, at an
airport with a Tower, CTAF, Unicom or Radio, it goes to whom you call
once out of its zone:

- **on a VFR route:** its FIS, then its Approach, its Departure radar
  and its Center;
- **on an IFR or mixed (IFR and VFR) route:** its Departure radar, its
  Approach, its Center and its FIS;
- **on either,** then its CTAF, and last its Unicom.

E.g. at EPZG, its FIS `POZNAN INFORMATION` after the Tower:
`COM1 standby FIS 126.300: EPZG's POZNAN INFORMATION, of the sim's airport data`.

Where MSFS's data has no FIS of the airport, with an openAIP key its FIS
is openAIP's, of the FIS sector over it, e.g. at EDMK
`COM1 standby FIS 126.950: MUENCHEN INFORMATION, of openAIP (www.openaip.net), CC BY-NC 4.0`,
see [The FIS of an airport](names.md#the-fis-of-an-airport). Without a
key or an answer, it has none.

Without a next frequency, COM1's standby stays as it is.

### What counts as a FIS

A FIS, the flight information service, is a frequency that MSFS's data
names with the whole word `INFORMATION`, e.g. `POZNAN INFORMATION`, or
that is of the kind FSS there.

<details>
<summary>What isn't a FIS, and a UK field's own AFIS</summary>

These aren't a FIS:

- an ATIS, AWOS or ASOS, whatever its name;
- an FSS named `RADIO`, e.g. `MCALESTER RADIO`;
- a German field's own station named `INFO`, e.g. `INGOLSTADT INFO`;
- the field's [Radio](#what-counts-as-the-fields-radio);
- at a field without a Tower, an FSS named after the field. One named as
  an FIR's is a FIS all the same, e.g. `LONDON INFORMATION` at LONDON
  CITY or `MILANO INFORMATION` at LIMB, and so is one of another name,
  e.g. `LANGEN INFORMATION`.

A FIS of MSFS's data on COM1's active frequency, e.g. a UK field's own
AFIS, doesn't count for the standby. Where the field's own station is
named `INFORMATION`, as a UK AFIS, e.g. `WELLESBOURNE INFORMATION`, the
next FIS goes on standby, e.g. `LONDON INFORMATION`.

</details>

### What counts as the field's Radio

MSFS's data has a German field's "Radio" or "Info" as an FSS. The Radio
is such an FSS, named after the field, at a field without a Tower, CTAF
or Unicom. A CTAF or Unicom that is a FIS of another name doesn't count
here: it comes next, after the Radio. E.g. at EDMK, `KEMPTEN-DURACH`,
the FSS `KEMPTEN` is Kempten Radio.

At a US field no FSS is the Radio, as it is Flight Service.

<details>
<summary>When an FSS counts as named after the field</summary>

- **By its words:** each word of its name is one of the airport's name
  or city in MSFS's data, with or without its accents or umlauts, e.g.
  `MUEHLDORF` of Mühldorf. Single letters, e.g. of `A/G`, and the words
  `RADIO`, `INFO`, `INFORMATION`, `AFIS` and `FIS` are left out of this.
  The city's state or province doesn't count, nor do words such as
  `AIRPORT`.
- **Named as an FIR's:** an FIR's station is named after a city, e.g.
  `LONDON INFORMATION` at Elstree. So one named `INFORMATION` or `FIS`,
  or `INFO` except at a German field, e.g. France's `LYON INFO`, or
  `RADIO` at a Canadian one, counts by the airport's name only. Where
  that name has several words, it counts only by one after the first,
  e.g. `LETNANY INFORMATION` at LKLT, Praha Letňany, not
  `PRAHA INFORMATION`.
- **At a UK field,** whose own AFIS is an `INFORMATION`, only London's
  and Scottish count as an FIR's.
- **Of several,** one not named as an FIR's comes first, e.g.
  `PADOVA RADIO` before `PADOVA INFORMATION` at LIPU.
- **A US field** is told by MSFS's region of it, K, P, TJ or TI, else by
  an ident of 4 characters such as `KMLC`.
- **A name MSFS gives as a key of its texts** counts only where the
  avionics translate it, which the EFB app may not.

</details>

### COM2: the ATIS, or guard

| The airport in MSFS's data | COM2's active                                                                    | COM2's standby                                            |
| -------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------- |
| two ATIS or more           | the departure ATIS, else the first not named an arrival's, else the arrival ATIS | another ATIS on another frequency, the arrival ATIS first |
| one ATIS, as EDDM          | the ATIS                                                                         | guard, `COM2 standby guard 121.500`                       |
| no ATIS                    | guard, `COM2 guard 121.500`                                                      | stays as it is                                            |
| no airport there           | guard                                                                            | stays as it is                                            |

Their names in MSFS's data tell the departure and the arrival ATIS
apart, e.g. `ATIS DEP` or `ARR ATIS`.

The MFD shows guard on the active as `COM GUARD`, e.g. `COM TWR/GUARD`.
Where the standby holds guard already, e.g. of an earlier flight, guard
then shows on both sides.

### The receive of both radios

Each COM radio's receive is turned on, so that you hear both, also
without an airport there, e.g. `COM2 receive on`. The mic, the radio you
transmit on, stays as you set it, and no receive is turned off.

It is turned on where the audio panel's button shows it off, also on the
radio you transmit on, by `COM1_RECEIVE_SELECT` or
`COM2_RECEIVE_SELECT`, as the button does. Where MSFS doesn't tell the
button, it goes by whether the radio receives. MSFS reads that as on for
the radio you transmit on, so that one stays as it is.

### One frequency listed twice, at 25 and 8.33 kHz

Where MSFS's data lists one frequency twice, once as the 25 kHz value
and once as its 8.33 kHz channel, the station's channel goes on the
radio. E.g. at EDAQ, with its Tower 135.150 and its FSS `OPPIN` 135.155,
`COM1 Tower 135.155: EDAQ's, of the sim's airport data`, and the FSS, of
the active's frequency, doesn't go on standby.

Frequencies are the same by what they tune, as 8.33 kHz channels are
named: in each block of 25 kHz, e.g. from 135.150, the channels 135.150
and 135.155 tune 135.150, 135.160 tunes 135.158 and 135.165 tunes
135.167.

### No airport found at the start

Where the route's lookup found no airport there, e.g. as MSFS still
loaded the flight, the set-up looks for it again, by its code as
SkyDemonConnect finds it among MSFS's airports, then within 1 NM. Found
neither way, its line says so, e.g.
`COM frequencies of the departure not set: no airport at the route's start in the sim: none within 1 NM of it, nor EDDP by its code`.

## NAV and ADF

The NAV radios leapfrog the route's VORs, so that NAV1's flip-flop past
the first VOR tunes the next:

| Radio | Active         | Standby        |
| ----- | -------------- | -------------- |
| NAV1  | the first VOR  | the second VOR |
| NAV2  | the second VOR | the third VOR  |
| ADF   | stays as it is | the first NDB  |

Each line has the station's ident and name, openAIP's, else MSFS's, e.g.
`NAV1 114.70 RDG (RODING): the route's first VOR` or
`NAV1 standby 117.80 DKB (DINKELSBUEHL): the route's second VOR`, see
[Names from the sim's navigation data](names.md#names-from-the-sims-navigation-data).
The MFD's line has the actives' idents alone, e.g. `NAV RDG/DKB`.

The active and the standby are set by `NAV1_RADIO_SET_HZ` and
`NAV1_STBY_SET_HZ`, or NAV2's, which the G1000 NXi, the G3000 and the
G3X Touch pass to the radios as they are.

### When a NAV radio or the ADF isn't set

- **Fewer VORs:** what has none stays as it is, its line saying so, e.g.
  `NAV1 standby and NAV2 not set: no second VOR on the route` or
  `NAV2 standby not set: no third VOR on the route`.
- **No VOR on the route:** `no VOR on the route`, for a route without
  such a radio aid, and `ADF not set: no NDB on the route` without an
  NDB.
- **A radio aid that isn't a VOR to tune:** the NAV line says why of the
  route's radio aids, two and how many more, by their number from the
  departure, as the log counts them:
  - `NAV not set: point 12 RDG: loaded as a user waypoint`, where MSFS's
    search found no VOR or NDB there, didn't answer, or found the same
    as for the point before;
  - `point 12 RDG: a TACAN, no VOR`, also a DME or an ILS;
  - `point 12 RDG: no frequency`.

## Heading and course

- **The heading bug** goes to the first leg's magnetic course: its true
  course less MSFS's magnetic variation there. Without an autopilot it
  isn't set, `Heading bug not set: no autopilot`.
- **The course (CRS or OBS) of each NAV radio** goes to the course in to
  the VOR on its active, NAV1's the first, NAV2's the second, on the leg
  of the route to it. It is magnetic by the station's own declination,
  else by MSFS's variation there, e.g.
  `NAV2 course 015°: the leg to DKB's magnetic course, 012° true, variation 3° W`.
  A NAV radio without a VOR takes the first leg's course. Where the
  first VOR ends the first leg, NAV1's is about the first leg's.

A course other than the heading bug's is on the EFB app's status line as
`CRS1` or `CRS2`, e.g. `HDG/CRS1 093, CRS2 015`, but not on the MFD,
whose line stays short; the other radio's then goes by its own name
there too, e.g. `HDG/CRS1 093`.

A first leg of no length sets neither:
`Heading and course not set: a first leg of no length`.

## Altimeter

The altimeter goes to QNH, MSFS's sea-level pressure there, which has
the altimeter show the field's elevation in the sim. It is rounded down,
as ICAO rounds a QNH, and then set to exactly that value, so that the
altimeter shows what the line says. A pressure below 900 or above 1100
hPa isn't set:
`QNH not set: the sim's sea-level pressure of 1101 hPa is out of range`.

### hPa or inHg

The QNH is in the unit the field gives it in:

- **hPa,** to whole hPa, e.g. 1018.6 hPa as
  `Altimeter set to QNH 1018 hPa: the sim's sea-level pressure`,
  `QNH 1018` on the MFD;
- **inHg,** to 0.01 inHg, e.g. `Altimeter set to QNH 29.92 inHg`,
  `QNH 29.92`, at a field of the USA, also Alaska, Hawaii, Guam and the
  US Pacific islands, American Samoa's too, of the Marshall Islands,
  Micronesia and Palau, Puerto Rico and the US Virgin Islands, of
  Canada, Mexico, Japan, Belize and the Bahamas.

Elsewhere, e.g. in Kiribati, South Korea or Colombia, and where the
set-up knows no airport, it is in hPa. An altimeter in the other unit
shows its nearest, e.g. 29.92 inHg as 1013 hPa, 1018 hPa as 30.06 inHg.

The field's country is told by its ICAO code, or the route's for it
where MSFS hasn't found the airport. Of an ident that isn't one, e.g. a
US field's `1G4`, it is told by MSFS's region of it or, without one, by
its place.

### An altimeter on STD

The QNH goes in by MSFS's B key (`BAROMETRIC`), which takes the
altimeter off STD where the aircraft does, then by that exact value
(`KOHLSMAN_SET`). An altimeter left on STD, as MSFS's own gauges and the
G3000 show it, isn't taken:
`Altimeter QNH 1018 hPa not taken by this aircraft (the altimeter is on STD)`.
The G3000 keeps the QNH told as its preselected setting then, the first
PFD's, not a second PFD's: push the BARO knob to leave STD.

<details>
<summary>Rounding, a second altimeter, and when STD counts as taken</summary>

- It is read back from the first altimeter.
- An aircraft that takes the B key but not the exact value holds MSFS's
  sea-level pressure, and one may round it to whole hPa. Where its
  altimeter shows another number than the QNH told, the line says what
  it shows, e.g. `(taken as 1019 hPa)`, and so does the status line.
- A second PFD's or a standby altimeter that the B key set gets the same
  exact value, also where the first stays on STD.
- An altimeter that took the QNH counts as taken, whatever MSFS's STD
  flag of another aircraft says, and so does one on STD where the QNH
  reads as the standard pressure, 1013 hPa or 29.92 inHg.

</details>

## The autopilot's altitude

The altitude preselector goes to an altitude of the route, to 100 ft. A
flight level goes in as its feet, e.g. FL65 as 6500 ft.

- **A VFR route** sets the altitude of the first leg, or the route's
  altitude where that leg has none of its own.
- **An IFR route,** also SkyDemon's IFR+VFR, sets the route's filed
  level, whatever its first leg, e.g.
  `Autopilot altitude 8,000 ft: the route's filed level`. An IFR route
  without a route level takes its first leg's, as a VFR route does.

ATC's initial clearance may be lower. The set-up runs once, at the
start, so set that yourself after it.

### When the altitude isn't set

- **Not tried:** while an altitude hold is engaged,
  `Autopilot altitude not set: altitude hold on`, for a route without an
  altitude, `no altitude in the route`, and in an aircraft without an
  autopilot, `no autopilot`.
- **Not taken:** the aircraft doesn't take MSFS's event for it, the
  preselector stopped short of it [by steps](#by-steps), or its avionics
  don't [take it as selected](#not-initialised). Not taken, or changed
  meanwhile, the log says what the aircraft holds, to tell why, e.g.
  `ALT 5000, the aircraft holds: indicated altitude 1203 ft, AUTOPILOT ALTITUDE LOCK VAR:1 2000 ft, :2 0 ft, :3 0 ft, slot 1, autopilot off, altitude hold off`.
- **Black Square's Bonanza:** its KAS 297B altitude selector doesn't
  take MSFS's event, and is set
  [by its knob](avionics.md#other-avionics).

### By steps

Some autopilots take MSFS's event as one step towards the altitude: the
G3X Touch's, and the G1000 NXi's unless the aircraft sets its
`alt-sel-compat` to false or announces a KAP 140. They get the event
again, half a second or more apart, until they hold the altitude.

<details>
<summary>How large the steps are, how many, and where they stop</summary>

Each step is 1000 ft, or 100 ft within 999 ft, or 500 or 50 m with the
PFD in metres. The first goes from the indicated altitude, maybe away
from it. E.g. it takes 12 steps from 653 ft to 4,500 ft, some 6 seconds.

It sends at most 12 more than the thousands between, 60 in all, and
stops after two in a row that didn't move it. Steps that go back and
forth around the altitude, e.g. of 50 m, stop at the nearer, taken as
the aircraft has it, e.g. `(taken as 4429)`.

SkyDemonConnect's log says how many it sent, e.g.
`route: the G1000's cockpit set-up: ALT 0 stepped by K:AP_ALT_VAR_SET_ENGLISH: 12 x, ALT now 4500`.
Stopped short, it is not taken, e.g.
`…: ALT 0 stepped by K:AP_ALT_VAR_SET_ENGLISH: 5 x, ALT now 2700: stopped, 2 in a row didn't move it`.

</details>

### Not initialised

In a G1000 NXi, G3000 or G3X Touch the avionics' altitude select may not
be initialised yet: until it takes an altitude other than the one it
holds, the PFD shows none selected and the autopilot arms no altitude
capture. The route plugin sees that and initialises it. Still not
initialised, it is not taken, its line ending in
`(no altitude selected on the avionics)`.

<details>
<summary>How the plugin initialises it</summary>

Where it isn't initialised while the preselector holds the altitude
already, e.g. of a flight before, the plugin sends 100 ft above first,
then the altitude, as above. An autopilot that takes the event as a step
takes the first as a step from the indicated altitude. It logs it, e.g.
in a G3000
`ALT 4500 not initialised by the avionics: sent 4600 first, ALT now 4600`,
then `ALT 4500, initialised by the avionics now`.

</details>

## What the MFD and the EFB app say

- **The MFD** says what it set in one line, e.g.
  `SkyDemonConnect: Cockpit set: ALT 5500, HDG/CRS 075, QNH, COM, NAV, LOAD`,
  and what the aircraft didn't take after `not taken:`, as a warning.
  Its parts are shortened to fit, then the last ones left out, `…` in
  their place, so that what wasn't taken is named; a list of it too long
  even so is cut short.
- **The EFB app's status line** says it in full, with the time, e.g.
  `Cockpit set 14:32Z: ALT 5500, HDG/CRS 075, QNH 1018, COM DEL/ATIS, NAV INN, fuel and payload`,
  after a green dot, amber where something wasn't taken.
- **The status line tapped** lists it all: each value and where it came
  from, e.g. `COM1 Delivery 121.855: EDDP's, of the sim's airport data`,
  and what wasn't set and why, e.g. `ADF not set: no NDB on the route`.

<img src="images/efb/flight-status-936.png" width="420" alt="The EFB app's status line tapped: below it, each value the cockpit set-up set and where it came from, e.g. Autopilot altitude 2,500 ft: the route's first leg, and what it didn't set and why, e.g. ADF not set: no NDB on the route, then Send again">

The status line tapped, in flight.

What the EFB app set up itself stays there until another route comes or
the flight ends. What the route plugin set up comes after the avionics'
name, e.g. `The G1000: Cockpit set 14:32Z: …`, as SkyDemonConnect hands
it on, at the time the app first had it, also once it read its values
again, and stays until the flight ends.

### Before it has set up

Until it has set up, the status line says what it does, in grey, e.g.
`Cockpit set-up waits for the avionics' power` or
`Cockpit not set up: taxiing`. Tapped, it shows below it the route it is
for and why, e.g. `For EDSB-EDDS: sent by itself at its start`, and,
while it waits for the avionics' power, the
[power signals](#waiting-for-the-avionics-power).

### In the log

What it does and did also goes to SkyDemonConnect's log, as it changes,
its lines on one, between bars, e.g.
`route: the EFB's cockpit set-up: Cockpit set-up waits for the avionics' power | For EDSB-EDDS: sent by itself at its start | Power: avionics bus 0 V, …`,
and so does what a route plugin's does, e.g.
`route: the G1000's cockpit set-up: …`. See
[the set-up in the log](troubleshooting.md#the-cockpit-set-up-in-the-log).

## Read back and set again

Each value is set with MSFS's standard event for it, e.g.
`AP_ALT_VAR_SET_ENGLISH`, `HEADING_BUG_SET`, `VOR1_SET`,
`COM_RADIO_SET_HZ`, `NAV1_STBY_SET_HZ` or `ADF_STBY_SET`. It is read
back 2 seconds after it was set: the autopilot's altitude 2 seconds
after its last [step](#by-steps), and the fuel and payload 2 seconds
after they were put in.

- **Not taken:** unchanged then, as in an aircraft that doesn't take
  that event, e.g. `COM2 ATIS 123.130 not taken by this aircraft`.
- **Rounded:** one the aircraft rounds to its own steps, e.g. a radio of
  25 kHz channels 121.855 to 121.850, is taken as it has it, e.g.
  `COM1 Delivery 121.855: EDDP's, of the sim's airport data (taken as 121.850)`.
- **Changed meanwhile** to another value, its line says so, e.g.
  `COM1 Delivery 121.730: changed to 121.900 meanwhile`.

### Read again 10 and 60 seconds later

An aircraft whose radios boot slower than the avionics' power lasts,
e.g. with a TDS GTN, may put back its own frequency over the one set:
the one it held before, or another it stored. Or it may not take it at
all while it boots. So each value is read once more 10 seconds later,
and each radio's frequency once more 60 seconds after the set-up. What
the aircraft didn't keep is set again, once.

Until that first read the aircraft's own change can't be told from
yours: set yours after it. A frequency you set back to what the radio
held before may be set again for about 70 seconds after the set-up.

<details>
<summary>What is set again, and what stays yours</summary>

**After 10 seconds,** counted from the last of the read backs, so after
a long climb of the autopilot's altitude by steps that much later:

- Any value no longer as set, not taken or changed meanwhile is set
  again, once, while the switch is on and the aircraft at the start, not
  taxiing. It is read again 10 seconds later, e.g.
  `COM1 Ground 121.830: EDSB's, of the sim's airport data (set again after the aircraft put back 124.850)`,
  or `… (set again after the aircraft didn't take it at first)`.
- Changed again, it is not taken, e.g.
  `COM2 went back to 124.325 after it was set, also when set again: the aircraft's radio keeps its own`.
  So is one not set again, e.g. `…, not set again: taxiing`.
- One not taken at first stays not taken where the set again isn't taken
  either.

**After 60 seconds,** each radio's frequency taken by then, as a GTN 650
may finish booting, and put back its own, only after the first read:

- One back at the aircraft's own, what it held before the set-up or put
  back since, is set again, once, and read again 10 seconds later, its
  line saying so as above.
- One you tuned to another frequency, or a radio you flipped, stays
  yours, only logged. So does one not set again, e.g. while taxiing, not
  said as not taken.
- None is read after that.

The status line and its list say so anew, at the time of the set-up, and
the MFD where its line changed.

</details>

## Saved again in SkyDemon

The same route saved again in SkyDemon before the flight, the same
file's from the same start, e.g. with another level, sets again what it
changed of the set-up. What you changed since the set-up stays, and so
does the QNH. It sets again:

- **the autopilot's altitude** to the new level;
- **the heading bug and courses** to a new first leg;
- **the NAV radios** to new VORs, also those a route of fewer VORs left
  alone, and a NAV radio's course to a new VOR or leg to it;
- **the ADF's standby** to a new first NDB;
- **the COM frequencies** where MSFS's data of the airport changed
  since, e.g. `COM2 standby guard 121.500, changed in the sim` as an
  ATIS came, and COM1's standby where the route's rules changed, VFR or
  not, which order it, e.g.
  `COM1 standby Approach 120.400: …, changed in SkyDemon`.

The fuel and payload load again as
[Fuel and payload](efb.md#loaded-again-as-changed-in-skydemon) of the
EFB app says.

Its lines say so, e.g.
`Autopilot altitude FL110: the route's filed level, changed in SkyDemon`,
and so does the status line, e.g.
`Cockpit set again 14:40Z (changed in SkyDemon): ALT FL110`, or, of the
COM frequencies alone,
`Cockpit set again 14:40Z (changed in the sim): COM GUARD`, and the MFD,
`SkyDemonConnect: Cockpit set again: ALT FL110`. Where you changed all
it would set again, or it set only a standby, which the summary doesn't
name, they say `Cockpit set again: nothing set`.

<details>
<summary>What stays as it is</summary>

Each goes in only where the aircraft still holds what the set-up put
there, or, of one it didn't take, what it held then:

- **One you changed since** stays, e.g.
  `ALT 9000 stays, not set to 11000: you changed it after the set-up`.
  So does one it didn't take, or a side it didn't set, that changed
  since, which the aircraft may have done itself:
  `…: changed after the set-up`.
- **A value that already holds what it would set,** also as the aircraft
  rounds it, e.g. a radio you flipped or an altitude you set, counts as
  set.
- **A COM radio's standby** the set-up didn't set goes in only with its
  other side set again, and where it holds what it held at the last read
  back.
- **A NAV radio's side** the set-up didn't set, e.g. NAV2's standby
  without a third VOR then, goes in where it holds what it held at its
  other side's last read back, else right before the set-up.
- **The NAV sides of VORs the route no longer has** stay as they are,
  said in one line, e.g.
  `NAV1 STBY, NAV2 and NAV2 STBY stay as they are: their VORs no longer on the route`.
- **A course** goes to a new VOR only with the radio on that VOR, e.g.
  `CRS2 093 stays, not set to 015: NAV2 isn't on DKB`. A course to a VOR
  the route no longer has stays while its radio is on it, e.g.
  `CRS2 015 stays: NAV2 still on DKB, no second VOR on the route now`.

</details>

<details>
<summary>When it sets again</summary>

It waits as the set-up does, for the set-up to have run, the switch on,
and the aircraft on the ground at the start, not taxiing, and is given
up once the aircraft has flown. One saved again meanwhile goes after it.
It reads back, and once more 10 seconds later.

</details>

## Anew with a tap

**Send to avionics** or **Send again** in the EFB app sends the route,
and once it is handed to the avionics sets up the cockpit for it anew:
all of it, also what the set-up set before in this flight, e.g. after a
GTN restarted and put back its own frequencies.

**Only where it can:** with the switch on, on the ground at the route's
start, not taxiing, before the aircraft has flown or in a turnaround,
waiting for the avionics' power at most. A tap in flight, or away from
the start after a set-up, e.g. on a route saved during the flight, only
sends the route: the log says why it set up nothing, and a notification
too where it gives up a tap's set-up still waiting.

**The fuel and payload** load only with the engines off and the parking
brake set, and only where you changed none of them since, see
[Fuel and payload you changed](#fuel-and-payload-you-changed).

**Where a route plugin loads the routes,** the app sends nothing, and
the plugin's set-up stays as it is.

<details>
<summary>Until it sets, and the read again</summary>

- **Until it sets,** what was set up stays, also on the status line.
  Should the aircraft taxi, leave the start or fly first, the switch be
  turned off, SkyDemonConnect lose the route or another route come
  meanwhile, it stays for good, and a notification says why, once, as
  for a tap while taxiing, e.g. `Cockpit not set up anew: taxiing`. Tap
  again stopped at the start, before the aircraft has flown; once it
  has, only the next flight or turnaround sets up. With the switch
  turned off on purpose, only the log says so.
- **Nothing set up yet:** where nothing was set up in this flight yet,
  it sets up as at the start, and waits as that does, the status line
  saying why, e.g. `Cockpit not set up: taxiing`, and, tapped,
  `For EDSB-EDDS: sent with a tap on Send`.
- **Read again:** it reads back, again 10 seconds later, and its
  frequencies once more 60 seconds after the set-up, as
  [at the start](#read-again-10-and-60-seconds-later); the set-up it
  replaces reads nothing more. To that last read, a frequency the
  aircraft held before the first set-up, or put back after it, is still
  its own, e.g. one a GTN puts back as it finishes booting.

</details>

## A turnaround

Landed, and on blocks with every engine stopped, as the
[block times](efb.md#the-block-times) have them, the aircraft counts as
not flown again until it flies again, also once an engine starts for the
next flight. The newest route at its start sets up as at the flight's
start, once, by the same rules, and says so, e.g.
`For SimBrief EDDP-EDAC: after the landing at EDDP, on blocks with the engine stopped`.
The arrival presets stay as they are.

Where the newest route doesn't start at the stand, none counts for the
next flight from there, and the airport there sets up alone, see
[Without a route](#without-a-route).

### Which route it sets up

It may be the next of a plan with
[several landings](routes.md#routes-with-several-landings), a SimBrief
plan imported after the landing, or a route saved in SkyDemon at the
stand, also with the engine running again, while none set up since. It
may also have come before the turnaround, e.g. saved in flight for the
next leg:

- **The G1000, the G3000 or the G3X Touch** set it up by its load where
  their flight plan is still that load, else load it by themselves then,
  or ask over a plan changed since, as at the flight's start. One you
  answered with **KEEP** on the G1000's question, or its no on the G3000
  or the G3X Touch, isn't loaded by itself then: they ask about it
  again, and **LOAD** sets it up.
- **The EFB app** sets up one it sent, else sends it.

**Not the route just flown:** it never sets up by itself for a route
from where the leg flown began, its first takeoff, within 1 NM, e.g. a
circuit, also one loaded or sent in flight, or a return to the
departure, whether or not it was set up there:
`Cockpit not set up: it starts where the aircraft took off`. Only a tap
on **Send to avionics** sets it up. The next route from an airfield a
few NM away sets up as any other.

### When it waits

A route that comes as the aircraft taxies in, or stands with an engine
running, waits until then, e.g.
`Cockpit not set up: after the landing, until on blocks with the engine stopped`.
It is given up should the aircraft fly first, e.g. a stop and go with
the engine running, to set up at the next turnaround at its start.

An aircraft whose engines MSFS never showed running in the flight, e.g.
an electric one or a glider, stands on blocks for a turnaround only once
it stood still for 30 seconds with its parking brake set, or for 5
minutes without, as a Velis parked without it, not at a stop on the way,
e.g. at a holding point:
`Cockpit not set up: after the landing, until on blocks for 30 s with the parking brake set, or for 5 min`.

<details>
<summary>A touch and go, an engine restart, and the fuel and payload</summary>

- The set-up starts over once the aircraft slowed after the landing to
  below 30 kt: a touch and go or a bounce changes nothing of what was
  set up.
- An engine stopped and started again as the aircraft taxies in, e.g.
  after a stall, starts the [block times](efb.md#the-block-times) anew,
  but the turnaround still comes on blocks with it stopped.
- The fuel and payload load as at the start, by the
  [record of them](#fuel-and-payload-you-changed), which follows the
  burn and starts anew as the set-up starts over. What you changed in
  the leg before, e.g. the payload before its takeoff, no longer counts
  as yours. What you change from then on does and stays, e.g. a refuel
  at the stand, also with the engine running, or from a fuel truck.

</details>

## Without a route

Where [no route counts for the flight](efb.md#a-flight-without-a-route)
as it starts, in a turnaround or after a move on the ground, because the
newest starts elsewhere or none was saved, the set-up sets up the
airport where the aircraft stands, the nearest MSFS has within 5 NM of
it. It goes by the rules of a VFR route, as a flight without a route is
most likely VFR:

- **It sets** the [altimeter](#altimeter) to QNH, and the
  [COM radios](#com-radios) and their receive, as at a route's
  departure. E.g. COM1's active goes to the airport's Delivery and its
  standby to its Ground, COM2 to its ATIS, else to guard. At EPZG the
  FIS is on COM1's standby,
  `COM1 standby FIS 126.300: EPZG's POZNAN INFORMATION, of the sim's airport data`.
- **It sets nothing of a route's:** no autopilot altitude, heading bug,
  course, NAV or ADF, nor the fuel and payload or the fuel totalizer.

Its lines start with the airport and why, e.g.:

- `For EDDS, without a route: your newest route starts 120 NM away`;
- `For EDDS, without a route: no SkyDemon route on this PC`;
- in a turnaround,
  `For EDMA, without a route: after the landing at EDMA, on blocks with the engine stopped`.

The status line says e.g. `Cockpit set 14:32Z: QNH 1018, COM DEL/ATIS`
at EDDS, with its Delivery and ATIS, and the MFD
`SkyDemonConnect: Cockpit set: QNH 1018, COM DEL/ATIS`. Without an
airport within 5 NM it sets nothing, and says
`Cockpit not set up: no airport where the aircraft stands`.

### When it sets up without a route

It sets them as for a route, by the same rules: with the
[switch](#the-switch) on, once at the flight's start, once in each
turnaround and once after each move, on the ground, not after the
aircraft has flown, not taxiing, waiting for the avionics' power, read
back and read again 10 and 60 seconds later; never in the air. Not with
SkyDemon routes off in SkyDemonConnect's settings, as the switch can't
be turned then. The route plugin sets it up where it loads the routes,
else the EFB app.

### A tap or a route after it

- **Send to avionics** with no route for the flight sends the route and
  sets up the airport anew, all of it, as a tap does, e.g. to have QNH
  and the frequencies anew:
  `For EDDS, without a route: set up anew with a tap on Send`. Tapped
  while the set-up still waits, e.g. as the aircraft taxies, it sets up
  once that ends. The route's own set-up comes once the aircraft gets to
  its start on the ground, before it has flown, keeping what you changed
  since, as below. Tapped in flight, nothing is set up anew, as for any
  route.
- **A route that comes to count at the stand,** saved or imported there,
  sets up as at its start, all of a route's. Of what the set-up of the
  airport set, what you changed since stays yours, as for a route saved
  again, e.g.
  `COM1 122.500 stays, not set to 121.855: you changed it after the set-up`.
  A tap on **Send again** at the route's start sets up all of it anew,
  as any tap.

## Arrival presets

In flight, as the aircraft comes within 30 NM of the route's
destination, the COM radios' standby is preset for the arrival. Only the
standby frequencies: the active ones, and what you receive and transmit
on, stay as they are, so that nothing changes under you or under an ATC
program, e.g. BeyondATC. Flip-flop when it is time.

- **COM1's standby** goes to the first you call inbound: the
  destination's Approach, else its Tower, else its CTAF, else its
  Unicom, else its [Radio](#what-counts-as-the-fields-radio), e.g. at
  EDMK `COM1 standby Radio 124.005`, else its
  [FIS](#what-counts-as-a-fis), MSFS's, else, with an openAIP key,
  openAIP's, see
  [The FIS of an airport](names.md#the-fis-of-an-airport). Its line says
  which, e.g.
  `COM1 standby FIS 126.950 of openAIP (www.openaip.net, CC BY-NC 4.0)`
  or `COM1 standby FIS 128.950 of the sim's airport data`.
- **COM2's standby** goes to its ATIS: one MSFS's data names an
  arrival's first, e.g. `ARR ATIS`, then one named neither, then a
  departure one. Without an ATIS, COM2 stays as it is.
- **The destination's QNH,** where MSFS has a METAR there, is told,
  rounded down and in the [field's unit](#hpa-or-inhg) as at the start,
  never set.

A frequency MSFS's data lists twice
[goes on as the 8.33 kHz channel](#one-frequency-listed-twice-at-25-and-833-khz),
as at the start, e.g. at EDAQ `COM1 standby Tower 135.155`.

### When they come

They come once a destination in a flight, while the
[switch](#the-switch) is on, where the destination, the route's last
point, is an aerodrome MSFS knows. The aircraft must be nearer it than
the route's departure, so they don't come right after takeoff, e.g. only
past half way on a route of 20 NM. They never come for a circuit, a
route that ends within 1 NM of its start.

The one of the route plugin and the EFB app that sets up the cockpit
presets them. They follow the route SkyDemonConnect serves, the one you
fly in SkyDemon, also where the avionics kept their own flight plan,
e.g. as you answered **KEEP**, or didn't tap **Send to avionics**. A
route saved again in flight with another destination presets that one as
the aircraft comes within 30 NM of it. SimBrief's alternate, never
served by itself, is preset only where it is the route flown.

### What you tuned already

- A frequency you tuned already, on either COM radio, active or standby,
  isn't preset, e.g. after ATC handed you to the Approach. The
  notification says where it is, e.g.
  `Approach 120.855 on COM1 already`, `TUNED APP 120.855` on the MFD.
- A standby that holds the other of the two stays as you set it: the one
  for it goes on the other radio's standby then, e.g. with the Approach
  on COM2's standby the ATIS on COM1's.

### What the presets say

An EFB notification says it, e.g.
`Arrival EDDP: COM1 standby Approach 120.855, COM2 standby arrival ATIS 126.405, QNH 1012`,
and so do the log and the status line: last in its list, tapped, after
what the set-up did at the start, else on its own, amber where not all
was taken. A route plugin's whose set-up did nothing at the start shows
in grey after the avionics' name, as what its set-up does. The MFD says
it short, e.g.
`SkyDemonConnect: Arrival EDDP: STBY APP 120.855, ATIS 126.405, QNH 1012`.

<details>
<summary>Not taken, or tried again</summary>

- A frequency read back unchanged 2 seconds later is not taken, e.g.
  `COM2 standby ATIS 126.405 not taken by this aircraft`, and not set
  again.
- The destination is looked up as the departure is, by its code, then
  within 1 NM.
- One that didn't get to set, as MSFS didn't answer the lookup, or the
  switch was turned off, the aircraft landed or a newer route came
  meanwhile, tries again a few seconds later, a failed lookup 3 times at
  most. Once it set them, never again.

</details>
