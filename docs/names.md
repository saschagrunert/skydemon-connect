# Names of the route's points

SkyDemon saves a route's points as positions, without names.
SkyDemonConnect names each point by the first of these sources that has
a name for it:

- [your user waypoints](#names-of-your-user-waypoints) in SkyDemon, for
  the points SkyDemon has as yours;
- [openAIP](#names-from-openaip): airports, navaids and reporting points,
  with an API key of your own;
- [the sim's navigation data](#names-from-the-sims-navigation-data): its
  waypoints, VORs and NDBs, e.g. IFR waypoints;
- [GeoNames](#town-names-from-geonames): towns, without a key.

See also [how points are matched and named](#how-points-are-matched-and-named),
[which name goes where](#which-name-goes-where) and
[the FIS of an airport](#the-fis-of-an-airport).

A point none of them names gets a name of its kind, e.g. `VRP01`; for
each, **Open log** says how far the nearest point of openAIP's and of
the sim's was, see [the log](rules.md#names-in-the-log). The route
never waits for names: those that come later show in the EFB app's
pilot log, while the avionics keep the names they first got. The exact
rules:
[Names of the route's points](rules.md#names-of-the-routes-points).

## How points are matched and named

The G1000, the G3000 and the G3X Touch load a point as the sim's own
airport, VOR, NDB or waypoint where the sim has one right there, by its
ident, e.g. the reporting point `VP047`. Every other point becomes a user
waypoint, named by a short ident of its name, e.g. `E2` for `ECHO 2`, or
without a name by its kind: `VRP01` a reporting point, `AD01` an
aerodrome, `NAV01` a radio aid, `TWN01` a town, `USR01` one of your user
waypoints, `WPT01` any other point. Towns and your user waypoints are
always user waypoints. Runways, circuits and procedures aren't carried
over. While MSFS still loads its data, some points may not be found yet:
the MFD says so, and the route is loaded again once they are. The exact
rules: [Points matched to the sim's](rules.md#points-matched-to-the-sims).

## Which name goes where

Take the sim's reporting point `VP047`, which openAIP names `MIKE 3`, and
openAIP's `ECHO (EDXY)`, which the sim doesn't have:

| Output                                                                                                         | `VP047`, `MIKE 3`                                                                           | `ECHO (EDXY)`                     |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------- |
| [G1000, G3000, G3X Touch](avionics.md#the-g1000), the EFB app's [Send to avionics](avionics.md#other-avionics) | `VP047`                                                                                     | a user waypoint `E` there         |
| [The EFB app's pilot log](efb.md#the-pilot-log)                                                                | `VP047`, below it `MIKE 3`                                                                  | `E`, below it `ECHO (EDXY)`       |
| [TDS GTNXi](avionics.md#the-tds-gtnxi)                                                                         | `VP047`, on its map `MIKE 3 (VP047)`                                                        | a user waypoint `E` there         |
| [MSFS's flight plans](flight-plans.md#flight-plans-for-msfs)                                                   | a user waypoint `M3`; an airport by its code                                                | a user waypoint `E`               |
| [VATSIM's form](flight-plans.md#filing-on-vatsim), [SimBrief's page](simbrief.md#planning-in-simbrief)         | openAIP's code, e.g. `EDKB` or `NVO`, else the sim's ident, e.g. `UMVEG`, else the position | openAIP's code, else the position |

The forms never take a name, only codes. A number such as `VP047` goes to
SimBrief alone; VATSIM's form has the position there, and so has the
[ICAO flight plan](flight-plans.md#filing-on-ivao-and-other-networks) copied.

## Names from openAIP

With an API key of your own, SkyDemonConnect looks the points up in the
airports, navaids and reporting points of
[openAIP](https://www.openaip.net), e.g. VFR reporting points, which the
sim mostly lacks. Without a key it sends nothing to openAIP.

1. Log in on [openaip.net](https://www.openaip.net), open your profile's
   **API Clients** page, request a client and copy its API key.
2. In the tray menu, choose **Settings…** and paste the key into
   **openAIP key**. It is kept alone in
   `%LOCALAPPDATA%\SkyDemonConnect\openaip-key.txt`, never in the
   settings file or the log; the environment variable `OPENAIP_API_KEY`
   goes first.
3. It applies at once: the route gets its names within about 10
   seconds. If openAIP refuses the key, a balloon says so.

It asks openAIP for the route's countries by their codes, never for an
area or the points, see the [privacy policy](../README.md#privacy-policy).
The first time you fly in a country, its names take from seconds to
about a minute; then they are kept, also for offline use.

The names are © openAIP, [www.openaip.net](https://www.openaip.net),
under [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/),
and the pilot log credits them:
`Names: © openAIP (www.openaip.net), CC BY-NC 4.0`. SkyDemonConnect ships
none of that data and is not affiliated with openAIP. The exact rules:
[openAIP's names](rules.md#openaips-names).

### The FIS of an airport

With the same key, the
[cockpit set-up](cockpit-setup.md#what-it-sets) gets
the FIS of an airport whose data in MSFS has none, e.g. EDMK's only
frequency is Kempten Radio: for the departure on COM1's standby, and for
an [arrival](cockpit-setup.md#arrival-presets) with nothing else to call.
Its line credits openAIP, e.g.
`COM1 standby FIS 126.950: MUENCHEN INFORMATION, of openAIP (www.openaip.net), CC BY-NC 4.0`.
Without a key there is none, and the set-up goes on without it.

In flight, the EFB app shows
[the FIS where you are](efb.md#the-fis-where-you-are) from it too. The
exact rules:
[openAIP's FIS of an airport](rules.md#openaips-fis-of-an-airport).

## Names from the sim's navigation data

A point that is the sim's waypoint, VOR or NDB gets its ident, e.g. the
IFR waypoint `UMVEG`, which openAIP lacks, also without a key; nothing is
sent anywhere for it. SkyDemonConnect keeps MSFS's lists, so that a route
read at the desk is named too. In the pilot log and the cockpit set-up's
NAV and ADF lines, a VOR or NDB has MSFS's name of the station, e.g.
`NAV1 114.70 RDG (RODING)`.

Five-letter idents go in [VATSIM's form](flight-plans.md#filing-on-vatsim)
in place of the position, but MSFS doesn't tell an en-route waypoint from
a terminal or VFR one, which ATC may not know: check the route on the
form. The exact rules: [The sim's names](rules.md#the-sims-names).

## Town names from GeoNames

A point picked on a town gets the name of a
[GeoNames](https://www.geonames.org) place within 1 km, without a key:
from `places.bin.gz` next to `SkyDemonConnect.exe`, with the places of
500 people or more, and from GeoNames' list of the town's country, with
the villages, which SkyDemonConnect downloads by the country's code, so
the first time a village's name may come a few seconds later. Without
`places.bin.gz`, towns stay `TWN01` and the like.

The names are © GeoNames, [www.geonames.org](https://www.geonames.org),
under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), see
[NOTICE.md](../NOTICE.md), and the pilot log credits them:
`Town names: © GeoNames (geonames.org), CC BY 4.0`. SkyDemonConnect is
not affiliated with GeoNames. The exact rules:
[GeoNames' towns](rules.md#geonames-towns).

## Names of your user waypoints

A point that is one of your own user waypoints in SkyDemon gets its name
and identifier from SkyDemon's files in `SkyDemon\Waypoints` in your
Documents folder, also offline. One you just added or renamed gets its
name once SkyDemon has written its file. The exact rules:
[Your user waypoints' names](rules.md#your-user-waypoints-names).
