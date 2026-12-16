# Names of the route's points

SkyDemon saves a route's points as positions, without names.
SkyDemonConnect names them from four sources, each point by the first
that has a name for it, in this order:

- [your user waypoints](#names-of-your-user-waypoints) in SkyDemon, for
  the points SkyDemon has as yours;
- [openAIP](#names-from-openaip): airports, navaids and reporting points,
  with an API key of your own;
- [the sim's navigation data](#names-from-the-sims-navigation-data): its
  waypoints, e.g. IFR ones, VORs and NDBs, as the G1000 loads them;
- [GeoNames](#town-names-from-geonames): towns, without a key.

A point none of them names gets a name of its kind, e.g. `VRP01` or
`WPT01`, and the log says what was nearest, see
[Points without a name](#points-without-a-name). Where a point is one of
the sim's own airports, VORs, NDBs or waypoints, the avionics go by
that instead, see [Which name goes where](#which-name-goes-where).

How the avionics find the points among the sim's facilities, and name
the others, is in
[How points are matched and named](#how-points-are-matched-and-named).
See also [SkyDemon routes](routes.md), the [README](../README.md) and the
[reference](reference.md).

- [How points are matched and named](#how-points-are-matched-and-named)
- [Which name goes where](#which-name-goes-where)
- [Names from openAIP](#names-from-openaip):
  [the FIS of an airport](#the-fis-of-an-airport)
- [Names from the sim's navigation data](#names-from-the-sims-navigation-data)
- [Town names from GeoNames](#town-names-from-geonames):
  [the countries' places](#the-countries-places)
- [Names of your user waypoints](#names-of-your-user-waypoints)
- [Points without a name](#points-without-a-name)

## How points are matched and named

How the G1000, the G3000 and the G3X Touch find the route's points among
the sim's facilities, and name the others. The GTN, the EFB app and MSFS's
flight plans refer to this.

SkyDemon saves positions only, no names or airport codes, but what each
point is. Each of its aerodromes becomes the sim's nearest airport within
1 NM whose code is only letters and digits, so that a heliport with a
code such as `DE-0123` next to an airport leaves the airport its match;
the first and last one are the departure and destination. Where the
sim's nearest airport has such a code, the airport is taken only if it
lies within 500 m of it, as for a helipad on the airfield: an aerodrome
at a hospital's pad near an airport stays a user waypoint. Should the
sim's search find none where SkyDemonConnect, by the same rules, finds
one in the sim's list of airports, e.g. as MSFS still loads the flight,
the airport of that code is taken; where MSFS doesn't answer that
lookup within 10 seconds either, the point counts as not found yet, see
below, and where it answers that it has no such airport, e.g. an
add-on's since removed, it stays a user waypoint. Each radio aid
becomes the sim's nearest VOR or NDB within 0.25 NM, 463 m, and any
other point, e.g. a reporting point, an IFR waypoint or one SkyDemon
knows no type of, the sim's nearest waypoint, VOR or NDB within 0.1 NM,
185 m, as SkyDemon places it on one. The waypoints include the sim's
IFR, terminal, RNAV and VFR ones, so any of them within 0.1 NM takes
the point, and the VORs those of an unknown class or type too, as well
as DMEs and TACANs, but not ILSs or VOTs. Within 10 m of each other, a
VOR goes before an NDB, and for other points a waypoint before both.
That finds a VOR or NDB, an IFR or RNAV waypoint such as ERUKI or
ADMUM, and a VFR reporting point where the sim has one there among its
waypoints. A point found so is the sim's facility, by its ident, e.g.
`VP047`, also where [openAIP](#names-from-openaip) has a name for it,
e.g. `MIKE 3`.
A town is kept as your town, and one of your own user waypoints in
SkyDemon as your point, never matched to the sim's facilities, also one
right at it. Runways, circuits and procedures aren't carried over.

SkyDemonConnect finds the sim's waypoints, VORs and NDBs the same way,
by the same radii and order, for the outputs it writes itself, e.g. the
GTN's plan. A waypoint at a VOR or NDB of its ident, within 10 m, is
left out, as the G1000's search leaves out the waypoint the sim has at
each VOR and NDB: the VOR or NDB is the point, or the nearest other
waypoint. MSFS's list doesn't say which waypoint is such a twin, so it
is told by its ident, and the log says so for each one. Which name each
output shows, the sim's ident or a name from openAIP, GeoNames or your
user waypoints, is in [Which name goes where](#which-name-goes-where).

Every other point becomes a user waypoint at its position. With no names
in SkyDemon's route, unless they come
[from openAIP](#names-from-openaip), for a town
[from GeoNames](#town-names-from-geonames), or for one of your
user waypoints
[from SkyDemon's Waypoints folder](#names-of-your-user-waypoints),
the G1000 names it by what the point is there, numbered from 01 for each
kind along the route, so the flight plan shows these instead of the
names SkyDemon shows:

- `VRP01`, `VRP02`, …: a reporting point the sim has no waypoint for;
- `AD01`, …: an aerodrome the sim has no airport for, e.g. a glider or
  ultralight site;
- `NAV01`, …: a radio aid the sim has no VOR or NDB for, or whose search
  failed, see below;
- `TWN01`, …: a point picked on a town, which SkyDemon shows by the
  town's name, unless GeoNames names it, see above;
- `USR01`, …: one of your own user waypoints in SkyDemon that has no
  name from SkyDemon's Waypoints folder, see above: SkyDemon's route file
  has only its position, not its name;
- `WPT01`, …: any other point, and one on the same navaid or waypoint as
  the point before, which the G1000 would make one leg of with it.

After 99 of one kind the numbers go on with letters, `0A` to `ZZ`, for
1295 points of each kind. Each route loaded numbers them anew, `USR01`
and the other kinds alike, and the user waypoints of the route before
are removed from the map, but one a Direct-To still goes to: the new
route's point of that name takes the next free number of its kind
instead, e.g. a route with `VRP01` and `VRP02` and a Direct-To to
`VRP01` gets `VRP03` and `VRP02`. The MSFS 2024 G1000 NXi, the G3000 and
the G3X Touch cancel the Direct-To as they load a route, so the new
number only matters when they refuse a route and keep the flight plan
they had, Direct-To included. User waypoints you made in the G1000 stay
as they are, also one of the same name.

When MSFS doesn't answer the search for a navaid or waypoint within 10
seconds, e.g. while it still loads its data as the flight starts, that
point stays a user waypoint, named by its kind as above, and after two
such points the rest of the route's do. So does an aerodrome whose
airport MSFS doesn't answer for by its code, see above, though without
counting towards those two. The MFD says how many points weren't found
yet, apart from what the route was loaded without, e.g. points the G1000
refused. On the ground at the route's start the G1000 then loads it once
more, unless the flight plan was changed since, and the
[EFB app](avionics.md#other-avionics), if it sent the route by itself,
sends it once more when the points are found.

## Which name goes where

A point the sim has, found as the G1000 loads it, see
[How points are matched and named](#how-points-are-matched-and-named),
e.g. the VFR reporting point `VP047` near Innsbruck, which openAIP names
`MIKE 3`, and any other point, e.g. openAIP's `ECHO (EDXY)`, go to each
output so:

| Output                                                                                                 | A point the sim has                                                                                                                                                  | Any other point                                                                                      |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [G1000, G3000, G3X Touch](avionics.md#the-g1000)                                                       | the sim's, by its ident: `VP047`                                                                                                                                     | a user waypoint named by the ident of its name: `E`, else by its kind: `VRP01`                       |
| [EFB app's pilot log](efb.md#the-pilot-log)                                                            | top line the sim's ident, `VP047`; below the name: `MIKE 3`                                                                                                          | top line the user waypoint's ident, as in the G1000: `E`; below the name and position: `ECHO (EDXY)` |
| [EFB app's Send to avionics](avionics.md#other-avionics)                                               | the sim's, by its ident: `VP047`                                                                                                                                     | its position, named as the G1000's user waypoint: `E`                                                |
| [TDS GTNXi](avionics.md#the-tds-gtnxi)                                                                 | by its ident: `VP047`, which the GTN's map labels `MIKE 3 (VP047)`; an airport by its code                                                                           | its position, with a user waypoint named as in MSFS's flight plans: `E`                              |
| [MSFS's flight plans](flight-plans.md#flight-plans-for-msfs)                                           | an airport by its code; a navaid or waypoint as a user waypoint named by the ident of its name: `M3`                                                                 | a user waypoint named by the ident of its name: `E`, else by its kind: `VRP01`                       |
| [VATSIM's form](flight-plans.md#filing-on-vatsim), [SimBrief's page](simbrief.md#planning-in-simbrief) | openAIP's code where it has one item 15 takes, e.g. `EDKB` or `NVO`, else the sim's ident of a five-letter waypoint or a VOR or NDB, e.g. `UMVEG`, else its position | openAIP's code where it has one item 15 takes, else its position                                     |

The name is the first source's above: openAIP's `MIKE 3` goes before the
sim's `VP047`, so MSFS's flight plans name the point `M3`, after
openAIP's `MIKE 3`, and the pilot log's second line shows `MIKE 3`,
while the avionics and the GTN load the sim's `VP047`. The forms never
take a name, only codes. A VOR or NDB of the sim's that openAIP doesn't
name, e.g. without a key, shows MSFS's name of the station on the pilot
log's second line and in the cockpit set-up's NAV and ADF lines, see
[Names from the sim's navigation data](#names-from-the-sims-navigation-data).

## Names from openAIP

The sim has no names for many of the route's points, e.g. most VFR
reporting points. With an API key of your own, SkyDemonConnect looks the
points up in the airports, navaids and reporting points of
[openAIP](https://www.openaip.net). This is off without a key:
SkyDemonConnect then sends nothing to openAIP.

To turn it on:

1. Log in to your openAIP account on [openaip.net](https://www.openaip.net),
   open your profile's **API Clients** page, request a client and copy its
   API key.
2. In the tray menu, choose **Settings…** and paste the key into
   **openAIP key**. SkyDemonConnect saves it alone in
   `%LOCALAPPDATA%\SkyDemonConnect\openaip-key.txt`, which you may also
   write yourself, e.g. with Notepad, the key on its first line that
   isn't blank; the environment variable `OPENAIP_API_KEY` goes first.
   There is no option for it, so that the key is never on a command line
   or in the log.
3. It applies at once, as the balloon says: a route without names from
   openAIP gets them within about 10 seconds, the next route anyway. The
   log says `route: names from openAIP on`, or `off` and why; a key that
   isn't one, e.g. of more than one word, a balloon too. A key
   changed for another applies from the next route on; with SkyDemon
   routes off, at the next start with them on.

Each time a route is read, SkyDemonConnect tells the countries of its
points by the sim's airports near them: the countries of all within 30 km,
and that of the nearest within 300 km; an airport's ICAO code tells its
country, e.g. `ED` and `ET` Germany. For a territory, e.g. Jersey, it also
takes the country it belongs to, e.g. the United Kingdom, and for Kosovo
and Western Sahara the country whose ICAO codes their airports had, as
openAIP may list their data under either. The log says how many points
have no country. Of a route in more than 10 countries, only those of the
most points are asked for, and the log names the rest: a point only in
those has no name from openAIP. SkyDemonConnect takes the sim's airports
from the list it keeps for [VATSIM](flight-plans.md#filing-on-vatsim), so
until MSFS gave them once, there are no names; the log says so. While it
has only part of them, as MSFS gives in its main menu, points far from
those have no country yet, and the names are asked for again each minute
until the whole list came.

It then looks for each point among openAIP's airports, navaids and
reporting points of its countries: for an aerodrome the airport within
1 NM, for a radio aid the VOR or NDB within 0.25 NM, for a reporting
point the one within 300 m, and for a point SkyDemon knows no type of, a
reporting point within 100 m; the nearest one each time. A town is kept
as your town, never matched to openAIP's, which has no towns, and one of
your own user waypoints as your point, also one right at a reporting
point: it gets its name [from SkyDemon](#names-of-your-user-waypoints).
A point gets the name in full, a reporting point's with its
airport's ICAO code, e.g. `ECHO (EDXY)`, and an ident of up to 5 letters
and digits: the ICAO code, the navaid's identifier, or the name made
short, e.g. `NOVEMBER 1` becomes `N1`, `ECHO 2A` `E2A`, `Mühlwiese`
`MUHLW`: words of the spelling alphabet become their letters only in a
name of no others but numbers, and a number at the end of up to 3
characters stays, e.g. `AUTOBAHN 2A` becomes `AUT2A`. The log lists
each point named and how far openAIP's position was from SkyDemon's,
and why openAIP names none of a radio aid, see
[Points without a name](#points-without-a-name). The ICAO codes and the
navaids' identifiers, not the idents made short, also go in
[VATSIM's form](flight-plans.md#filing-on-vatsim) and
[SimBrief's dispatch page](simbrief.md#planning-in-simbrief).

In the G1000, the G3000 and the G3X Touch, a point the sim has no
facility for becomes a user waypoint named by its ident instead of
`VRP01` and the like, with a digit added where two would be the same,
e.g. `E2`, and so does the position the EFB app sends to other
avionics; airports, navaids and waypoints the sim has stay the sim's.
Each point keeps its own ident, and the digit makes one that no other
point of the route has as its own: with `ECHO` twice and `ECHO 2`, the
second `ECHO` becomes `E3`, so that `E2` is `ECHO 2`. An ident with a
digit gets none added, as it would read as another point, e.g. `TOW13`
for a second `TOWER 12`: such a second one is named by its kind
instead, e.g. `VRP01`.
[MSFS's flight plans](flight-plans.md#flight-plans-for-msfs) have the same
idents, but take the codes of the plan's airports as used too, e.g.
`EDKB2`, and so do [the GTN's user waypoints](avionics.md#the-tds-gtnxi).
The EFB app's pilot log shows the name in full below each point, with
`Names: © openAIP (www.openaip.net), CC BY-NC 4.0` below the legs.

Such an ident may be the same as a real ICAO code or navaid identifier,
e.g. a reporting point named after a town with a VOR: the G1000's
Direct-To may then list both, while the flight plan has ours, as our user
waypoints have a region of their own. This is still to be checked in the
sim.

The names never hold the route back: it goes to the avionics and the EFB
app at once, with the names of openAIP's data kept, see below, and the
others follow when they come. A country's data not kept yet takes about a
second for each thousand airports, navaids or reporting points of it, so
the first time a country is flown in, the route goes out without names,
which take from seconds to about a minute, e.g. for the USA; once kept,
the route has them from its first answer on. They don't make it a new
route, so the G1000 doesn't offer it again for them. So the idents depend
on when the route came: the G1000 and the EFB app each keep those they
first got for a route, e.g. `VRP01` and the like when the names came
later, for as long as the route stays the same in the flight, the EFB app
while it stays the newest route, also when loaded or sent again. The EFB
app's pilot log shows the full names below as they come. As each asks on
its own, the two may differ where names came in between. When not all
names came, e.g. offline, SkyDemonConnect asks again once openAIP lets it,
a minute later at the earliest, else after 5 minutes.

What is sent: only with a key, SkyDemonConnect asks openAIP's server
`api.core.openaip.net` for all airports, navaids and reporting points of
each country the route's points are in, and for the FIS sectors of the
country of an airport the cockpit set-up asks the FIS of, see
[The FIS of an airport](#the-fis-of-an-airport), by its two-letter code,
e.g. `DE`, never for an area or the points themselves, with your key,
which ties the requests to your openAIP account. The key goes to openAIP only, in a
header, and SkyDemonConnect never logs it or writes it anywhere.

openAIP's answers are kept in `%LOCALAPPDATA%\SkyDemonConnect\openaip`,
one file for each kind and country, a few MB for a large country, and
asked for again after 28 days, an AIRAC cycle; until there is an answer,
and offline, the names kept are used. An answer that isn't all of the
list, as one without items or whose pages hold fewer or more than it
counts, is an error, and replaces nothing kept; a country whose count
doesn't add up, or changed between its pages, as while openAIP's data is
edited, is asked for again an hour later. Those fetched more than 90
days ago are deleted when SkyDemonConnect starts, as are files left over
for a day from a write that broke off. An answer that can't be written,
e.g. to a full disk, is kept in memory while the route needs it, and not
asked for again meanwhile. A kind of a country of more than 50 pages of
openAIP's, 50000 items, of a page larger than 16 MiB, or whose items all
lack a name or a position, is
used as kept and asked for again a day later, also for the same route,
noted while SkyDemonConnect runs only. SkyDemonConnect asks at most once
a second. When a request for a page fails, the next try within an hour
goes on from that page, keeping the pages before it in memory. After
openAIP refused the key it asks nothing for an hour, and a balloon says
so, once until the key is saved again or SkyDemonConnect starts again.
After openAIP's site blocked the request it asks nothing for an hour
too, without a balloon: the log says so, with the title of the page that
Cloudflare, which guards the site, answered with. After openAIP said too
many requests came, it asks nothing for as long as openAIP says, else 15
minutes. Without an answer and nothing kept, the route has no names.

The names are openAIP's data, © openAIP,
[www.openaip.net](https://www.openaip.net), under its licence, which is
[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/):
non-commercial use, with attribution. SkyDemonConnect ships none of it:
each user fetches it with their own key. SkyDemonConnect is not
affiliated with openAIP.

### The FIS of an airport

Where MSFS's data has no FIS of an airport, e.g. EDMK's only frequency is
its Radio, Kempten Radio, the
[cockpit set-up](cockpit-setup.md#com1s-standby-whom-you-call-next) of the
EFB app or the route plugin asks SkyDemonConnect for openAIP's, with the
same key: for the departure where the FIS would go on COM1's standby,
e.g. "COM1 standby FIS 126.950: MUENCHEN INFORMATION, of openAIP
(www.openaip.net), CC BY-NC 4.0", and for an
[arrival](cockpit-setup.md#arrival-presets) where the destination has nothing else
to call, e.g. "COM1 standby FIS 126.950 of openAIP (www.openaip.net, CC
BY-NC 4.0)". It asks by the airport's position and code, on this PC
only, and waits for the answer for up to 8 seconds; SkyDemonConnect
answers the sim's pages only, not a web page in a browser. The FIS of
MSFS's data always goes first, but one on COM1's active frequency, e.g.
a UK field's own AFIS named `INFORMATION`, which doesn't count.

SkyDemonConnect tells the airport's countries by its ICAO code and by
the sim's airports near it, as for the names, and asks openAIP for all
FIS sectors of each, its airspaces of type 33, never for the airport's
position. Of those whose polygon holds the airport and that reach down
to GND, or to at most 1000 ft above it or 3000 ft above the sea, it
takes the one of the lowest lower limit, of several the smallest, and
its primary frequency, else its first a COM radio tunes, from 118.000
to 136.975 MHz in 25 kHz or 8.33 kHz channels. Its name is the
frequency's, e.g. `MUENCHEN INFORMATION`, else the sector's. A sector's
polygon of more than 4000 corners is thinned out to about that many, and
a country of more than 500 sectors is held back for a day, as one too
large to keep.

The sectors are kept as the names are, in the same folder as
`airspaces_DE.json.gz`, and asked for again after 28 days. A country
not kept is asked for as the set-up asks; one whose answer doesn't come
within 5 seconds comes for the next time, and the set-up goes on
without it. Without a cache folder, or where its file can't be written,
those fetched are kept in memory while SkyDemonConnect runs. A request
that failed isn't sent again for 5 minutes, or for as long as openAIP
holds SkyDemonConnect back, see above, which the log and the set-up's
console say, e.g. `openAIP's FIS sectors of DE couldn't be fetched;
asking again in 5m0s`. Without a key, with SkyDemon routes off,
without an answer, or with no sector over the airport, there is no FIS
of openAIP's, and the set-up goes on as without one. With a key, the log
says what it found, with openAIP's credit, e.g.
`route: FIS of EDMK (47.8190, 10.3510) from openAIP (www.openaip.net): MUENCHEN INFORMATION 126.950, of its FIS sector "FIS MUENCHEN", GND to FL 100`,
or why there is none, once each as it changes, see
[Troubleshooting](troubleshooting.md#the-cockpit-set-up-in-the-log);
without a key it says nothing of the FIS, and `route: names from openAIP
off` tells why, and with the routes off openAIP isn't asked at all.

The FIS sectors are openAIP's data too, © openAIP,
[www.openaip.net](https://www.openaip.net), under the same licence,
[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/), which
the set-up's and the arrival's lines credit.

## Names from the sim's navigation data

openAIP has VFR reporting points, but not the IFR waypoints of the
AIP's ENR 4.4, e.g. `UMVEG`, which SkyDemon may still show as a
reporting point, nor any name without a key. MSFS has them: SkyDemonConnect
asks it once a session, as it connects, for all of its waypoints, VORs
and NDBs of the whole world, as it does for its airports, and names a
point that is one of them by its ident, e.g. `UMVEG`. It never sends
anything anywhere for this.

A point is the sim's waypoint, VOR or NDB by the same rules, radii and
order as the G1000's route plugin loads it as one, twins left out, see
[How points are matched and named](#how-points-are-matched-and-named).
An aerodrome, a town and one of your own user waypoints are never looked
for, and a point on the same one as the point before gets no name of it,
as the G1000 makes it a user waypoint.

openAIP's name goes first where both name a point, with openAIP's own
radii, see [Names from openAIP](#names-from-openaip), e.g. a VFR
reporting point the sim has as a waypoint too; which outputs still go by
the sim's ident is in [Which name goes where](#which-name-goes-where).

The point's name and ident are the sim's ident, e.g. `UMVEG`, which the
G1000 and the EFB app take as they take openAIP's, see above, as do
[MSFS's flight plans](flight-plans.md#flight-plans-for-msfs), as a user
waypoint of that name. [The GTN's plan](avionics.md#the-tds-gtnxi) has the
point by that ident, as the GTN's own waypoint, VOR or NDB, and no user
waypoint of it. A waypoint's ident of five letters, an ICAO
name-code, and a VOR's or NDB's of two or three go in
[VATSIM's form](flight-plans.md#filing-on-vatsim) and
[SimBrief's dispatch page](simbrief.md#planning-in-simbrief) in place of
the position; one with digits, e.g. a terminal waypoint's, doesn't.
MSFS's list doesn't tell an IFR en-route waypoint from a terminal or a
VFR one: one of those with five letters goes in as its ident too, which
ATC may not know; check the route on the form. The EFB app's pilot log
shows the ident below the point, without a credit, or a VOR's or NDB's
name, see below.

MSFS's list has no names of its VORs and NDBs, but the route plugin and
the EFB app load each point's facility from MSFS, which has: of a point
that is the sim's VOR or NDB and has no name from openAIP, the EFB app's
pilot log shows the station's name below its ident, e.g. `RODING` below
`RDG`, and the cockpit set-up's NAV and ADF lines name it after the
ident, e.g. `NAV1 114.70 RDG (RODING)`, in MSFS's own case,
neither where it is the ident again. A name from openAIP goes first,
as do GeoNames' and your user waypoints' in the pilot log, though those
are never the sim's VOR or NDB; of a radio aid, only where openAIP names
it by the station's ident, so that its name of another station there
isn't taken as this one's. A name longer than 20 characters is cut in
the NAV and ADF lines, e.g. `INNSBRUCK INNSBRUCK…`. These names aren't
openAIP's, so they need no credit, and only these two show them: the
avionics load the sim's VOR or NDB by its ident, and the MFD's line of
the set-up has the ident alone.

MSFS gives the lists some seconds after SkyDemonConnect connected, also
in its main menu, where they may be only part of the world's: those are
asked for again as a flight starts. SkyDemonConnect keeps the whole
lists in `%LOCALAPPDATA%\SkyDemonConnect\fixes`, a file for each kind,
a few MB for the waypoints, so that a route read at the desk, or before
MSFS gave them, is named by them from its first answer on; each new
session's lists replace them. The names of the lists kept go only until
MSFS's own whole lists of the session came, which may differ, e.g. after
an update of its data, and then name the route anew, a minute later at
most, also where MSFS started after the route was named, and so do the
next session's. While MSFS is connected without lists kept, the names
wait for its lists up to a minute, as the GTN's user waypoints do.
Without MSFS and without lists kept, e.g. the first time, the route has
no such names until MSFS gave them. The names never hold the route
back. That MSFS 2024 gives the whole world's waypoints this way, as its
SDK documents, is still to be checked in the sim; the log tells how
many came.

The log says at the start `route: names from the sim's waypoints, VORs
and NDBs on`, as MSFS gives them `simconnect: 1000 VORs` and the like,
then:

- for each point named, e.g.
  `route: point 8 (ReportingPoint) is the sim's waypoint "UMVEG" (LO), 12 m away`,
  with its ICAO region and how far it was;
- of a VOR of MSFS's list, also its frequency, within the VORs' 108 to
  118 MHz, e.g. `is the sim's VOR "RDG" (ED), 114.70 MHz, 0 m away`;
- of one where MSFS says it sends a DME's signal but no VOR's, a DME,
  `the sim's DME "RDG"`, which the cockpit set-up likely doesn't tune,
  as it goes by MSFS's type of the VOR;
- of one where it says neither, `the sim's VOR "RDG" (ED), no signal`;
- of one of the lists kept, which keep neither, without them, and the
  same points once more as MSFS's lists come, where those say more, e.g.
  the frequency;
- for a waypoint left out as above,
  `route: point 3 (ReportingPoint): the sim's waypoint "SBG" is the twin of its VOR or NDB, left out`;
- while there are none,
  `route: names from the sim's waypoints, VORs and NDBs: MSFS hasn't given them yet`.

## Town names from GeoNames

A point picked on a town, which SkyDemon shows by the town's name, is
never matched to the sim's facilities or openAIP's, see
[How points are matched and named](#how-points-are-matched-and-named),
but gets a name from [GeoNames](https://www.geonames.org), of one of its
populated places within 1 km of SkyDemon's point. Other points, also
your own user waypoints, get no name from GeoNames.

SkyDemonConnect looks in two lists. GeoNames' places of 500 people or
more are in `places.bin.gz` next to `SkyDemonConnect.exe`, as in the
release zip, so they work offline, without a key or an account. They
miss many villages and hamlets that SkyDemon names, so SkyDemonConnect
also fetches all populated places of a town's country from GeoNames, in
the background, as described below. For each town it looks in its
country's list where that is kept, else in the bundled one.

Of the places within 1 km it takes the nearest, e.g. one 31 m away, of
those as near a seat first, else by name, with a few exceptions for
GeoNames' administrative seats, its places that are the seat of a
capital, a state or a district (`PPLC`, `PPLG`, `PPLA`, `PPLA2`) or of a
municipality or the like (`PPLA3` to `PPLA5`):

- A seat at the nearest place, less than 50 m from it, is the town: GeoNames
  often has a municipality's seat at the position of one of its hamlets.
- A capital, a state's or a district's seat at most 150 m farther than
  the nearest place is the town, so that a town in a city isn't named by
  a part of it a little nearer. Where the nearest is a part of a place
  (`PPLX`), e.g. a city's old town or district, such a seat anywhere
  within 1 km is the town, and a municipality's seat at most 150 m
  farther: farther, the part may be a village of its own.
- A seat never gives way. GeoNames may have a municipality's seat apart
  from the village a map names, e.g. 110 m from it and 100 m nearer to
  SkyDemon's town: that town gets the municipality's name, as nothing
  GeoNames has tells it from the many seats that are the town.

A town without a place within 1 km keeps `TWN01` and the like, as does
every town without `places.bin.gz`, e.g. an exe copied without it, or
with one of an older format; the log then says once, at the start,
`route: town names from GeoNames off` and why, and nothing is fetched
either.

The names come as the route is read, with its first answer, also without
an openAIP key, and don't make it a new route. A town gets GeoNames' name
in full, made one line of at most 40 characters as openAIP's names are,
and an ident made short alike, but without spelled letters, as a town is
none, e.g. `Mühlwiese an der Probe` becomes `MUHLW`, `Lima` `LIMA` and
`Victor Harbor` `VICTO`, which the G1000 and the EFB app take as they take
[openAIP's](#names-from-openaip): the town's user waypoint is named by it,
with a digit added where two would be the same. The ident is no official
code, so [VATSIM's form](flight-plans.md#filing-on-vatsim) and
[SimBrief's dispatch page](simbrief.md#planning-in-simbrief) keep the
town's coordinates. The log lists each town named, how far GeoNames'
place was from SkyDemon's point and which list it is from. The EFB app's
pilot log shows the name below the point, with
`Town names: © GeoNames (geonames.org), CC BY 4.0` below the legs, after
openAIP's credit when it names other points.

### The countries' places

A town's country is that of the nearest place of the bundled list
within 50 km, which SkyDemonConnect tells on this PC, without the sim's
airports; a town farther from any, e.g. far out at sea, has none, and
nothing is fetched for it. Near a border, where a place of another
country is less than 3 km farther than the nearest, the town is taken to
be in both. For each such country, of at most 10, those of the most
towns, SkyDemonConnect fetches GeoNames' list of it, e.g. `AT.zip` from
`https://download.geonames.org/export/dump/`, 1.5 MB for Austria, a few
tens of MB for the largest countries, and keeps its populated places,
reduced as the bundled ones and without those that are no more
(historical, abandoned or destroyed), about 200 kB for Austria. The
towns of the other countries, as the log names them, keep the bundled
list's names.

This never holds the route back: it goes to the avionics and the EFB app
at once, with the names of the lists kept, and the names of a list
fetched follow when it came, as [openAIP's](#names-from-openaip) do, also
under the same route. openAIP's names don't wait for GeoNames' list, nor
GeoNames' for openAIP's data, and a route saved meanwhile gets both as
they come. So the first time a country is flown in, a town may
show the bundled list's name, or `TWN01`, at first, and the village's
name in the EFB app's pilot log a few seconds later; as with openAIP's, the
G1000 and the EFB app keep the idents they first got for a route. Once
the list is kept, the route has the village's names from its first
answer on. A route without towns fetches nothing.

What is sent: only the country's two-letter code, in the file's name,
e.g. `AT.zip`, to GeoNames' download server `download.geonames.org`,
with `SkyDemonConnect/` and its version as the User-Agent; no key,
account, position or route. SkyDemonConnect fetches one country at a
time, at most one request a second. After an error it tries again after
5 minutes, after GeoNames refused a request (403) after an hour, and after
GeoNames said too many requests came (429) after as long as it says, else
15 minutes. After a request that timed out, as on a slow link (no
connection or no answer within 30 seconds, or a download not done within
15 minutes), or a download that broke off or isn't a whole zip, e.g. a
Wi-Fi's sign-in page, it tries again after an hour, twice as long each
time again, up to a day; a connection refused at once, as offline, is an
error as above. After a download that can't be written, e.g. to a full
disk, it tries again after an hour. A country GeoNames has no list of,
or one that can't be used, e.g. larger than 128 MiB or a zip without the
country's places, is asked for again a day later, also for the same
route; that is noted while SkyDemonConnect runs only, so after a restart
it is asked for again.

The lists are kept in `%LOCALAPPDATA%\SkyDemonConnect\geonames`, one file
for each country, e.g. `AT.bin.gz`, and fetched again after 28 days; until
then, and offline, the list kept is used, and without one the bundled
list. Those fetched more than 90 days ago are deleted when
SkyDemonConnect starts, as are files left over for a day from a download
or a write that broke off, e.g. `AT-123.zip.part` or `AT.bin.gz.456.tmp`.
In memory, SkyDemonConnect holds the lists of the countries the route
needs only, and reads the others again when a route needs them; a list
that can't be written, e.g. to a full disk, is held while the route
needs it, and fetched again for a later route that needs it again.

The bundled places come from GeoNames' `cities500`, which is downloaded
when the release is built, so they are as new as the release. Both lists
are reduced to the places' names, positions, countries and kinds, e.g.
administrative seats: their data is © GeoNames,
[www.geonames.org](https://www.geonames.org), under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), see
[NOTICE.md](../NOTICE.md). SkyDemonConnect is not affiliated with
GeoNames.

## Names of your user waypoints

SkyDemon's route file has only the position of a point that is one of your
own user waypoints, so the G1000 would name it `USR01` and the like.
SkyDemon keeps your user waypoints with their names in its `Waypoints`
folder, `SkyDemon\Waypoints` in your Documents folder, as GPX files whose
names end in `.userwaypoints.gpx`, e.g. `NoSync_SkyDemon
Waypoints.userwaypoints.gpx`. SkyDemonConnect reads all of them, up to 16
of 8 MiB each, when it starts and again when one is saved, added or
deleted, or, when one couldn't be read, e.g. an online-only OneDrive file
while the PC is offline, after a minute, then twice as long each time up
to 30 minutes. It names each point SkyDemon saved as a user waypoint by
the one of them nearest to it within 25 m. SkyDemon saves the route's
positions to a hundredth of a second of arc, the files' to 8 decimals of a
degree, so the two are within a metre; 25 m would still hold a position
rounded to a whole second. Other points, e.g. a town, a reporting point or
a point SkyDemon knows no type of, keep their names as above, also right
at one of your user waypoints. With `-routes`, the folder is the
`Waypoints` folder beside the nearest folder named `Routes` the given one
is in, else the one beside the given folder, as for the aircraft.

A user waypoint gets its name in full, made one line of at most 40
characters as openAIP's names are, and as its ident its identifier in
SkyDemon in capitals where it has one of up to 5 letters and digits, e.g.
`TST1`, else one made short from the identifier, else from the name, as
openAIP's are, e.g. `Test 1` becomes `TEST1`. Its category isn't used.
The G1000 and the EFB app take the ident as they take
[openAIP's](#names-from-openaip): the point's user waypoint is named by
it, with a digit added where two would be the same, and user waypoints
you made in the G1000 stay as they are. An identifier that is also a
real ICAO code or navaid identifier, e.g. `EDAC`, may make the G1000's
Direct-To list both, while the flight plan has yours. The ident is no
official code, so [VATSIM's form](flight-plans.md#filing-on-vatsim) and
[SimBrief's dispatch page](simbrief.md#planning-in-simbrief) keep the
point's coordinates. The EFB app's pilot log shows the name below the
point, without a credit: the names are yours.

The names come as the route is read, with its first answer, also without
an openAIP key or a network, and don't make it a new route. Should
SkyDemon write its file of user waypoints only after the route was
saved, e.g. for one just added or renamed, the route gets the name once
the file is written: the EFB app's pilot log shows it, while the G1000
and the EFB app keep the idents they first got for a route, as with
openAIP's names. The log says at the start
`route: names of your user waypoints in SkyDemon on`, with how many it
read of which file, or `off` and why, e.g. no folder, and for each route
which point is which of your user waypoints and how far it was, or how
far the nearest was.

## Points without a name

Once every source answered for a route, the log tells, once a route, of
each point left without a name that openAIP or the sim's waypoints,
VORs and NDBs would look up, the nearest one of each within 5 km, or
that there is none, to tell how far off the point was, e.g.
`route: point 6 (Unknown) has no name: nearest openAIP reporting point
"X" 640 m away, nearest sim waypoint "Y" 1.2 km away`. openAIP's part
is of the data kept only, and left out without a key.

Of a radio aid, openAIP's part says why it names none there, also where
the sim's VOR or NDB names the point by its ident, in one line a point:
e.g.
`route: point 12 (RadioAid) has no name from openAIP: no openAIP VOR or NDB within 0.25 NM, nearest openAIP navaid "RODING" (RDG) 740 m away`,
or `only an openAIP DME or TACAN within 0.25 NM: "RODING" (RDG) 12 m
away`, `openAIP's VOR or NDB 12 m away has no name`, `no openAIP VOR or
NDB within 5 km`, `openAIP has no navaids of CZ fetched or kept`,
`CZ left out of openAIP's, the route being in more than 10 countries`
or `no country for openAIP, no airport of the sim being within 300 km`;
a country of the point's whose navaids are missing or left out is told
after the rest, e.g. `…; openAIP has no navaids of CZ fetched or kept`.
As the rest, it is logged once a route, when every source first
answered: names that come later, e.g. once a country's navaids came,
log no line again, nor does the same route read again; another route
does.
