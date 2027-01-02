# Third-party files

[The planner in the browser](https://github.com/saschagrunert/skydemon-connect/blob/main/docs/web.md) links this page as its
**Licences**. Of what follows it contains parts of Go, the font Inter, and
data of GeoNames, of OurAirports, of openAIP, of DFS and of Copernicus DEM.

The release zip contains `SimConnect.dll`, unmodified, from the
Microsoft Flight Simulator 2024 SDK. It is Microsoft's, under the SDK
license in `MSFS SDK EULA.pdf`, and is not covered by SkyDemonConnect's
Apache License 2.0. It is included only so that SkyDemonConnect works
without installing the SDK.

`SimConnect.dll` needs the Microsoft Visual C++ 2015-2022 runtime (x64),
which most PCs that run MSFS already have; otherwise install
[`vc_redist.x64.exe`](https://aka.ms/vs/17/release/vc_redist.x64.exe) from
Microsoft.

With an API key of the user's own, SkyDemonConnect fetches names of
airports, navaids and reporting points, and FIS sectors, from
[openAIP](https://www.openaip.net) while it runs, by country, see
[Names from openAIP](https://github.com/saschagrunert/skydemon-connect/blob/main/docs/names.md#names-from-openaip). That data is
© openAIP, under openAIP's licence,
[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/), and is
not covered by SkyDemonConnect's Apache License 2.0. SkyDemonConnect keeps
what it fetched in `%LOCALAPPDATA%\SkyDemonConnect\openaip` on that PC:
the same data, under the same licence. Neither the release zip nor the
source contains any of it: the test data is made up.

The release zip and [the planner in the browser](https://github.com/saschagrunert/skydemon-connect/blob/main/docs/web.md) also contain
`places.bin.gz`, made from the `cities500` data of
[GeoNames](https://www.geonames.org) when the release is built or the page
is published, which names the towns of SkyDemon's routes, see
[Town names from GeoNames](https://github.com/saschagrunert/skydemon-connect/blob/main/docs/names.md#town-names-from-geonames). That
data is © GeoNames, [www.geonames.org](https://www.geonames.org), under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), and is not
covered by SkyDemonConnect's Apache License 2.0. It is modified: reduced to
each place's name, on one line and cut to 40 characters, its position,
rounded to 0.00001 degrees, its country and its kind (an administrative
seat, a part of a place, or another), in a format of SkyDemonConnect's
own. For a route with towns, SkyDemonConnect also downloads GeoNames'
lists of the towns' countries, e.g. `AT.zip`, and keeps their populated
places, modified alike, on that PC: the same data, under the same
licence. The source contains none of these: the test data is made up.

The planner in the browser and the source also contain the names of mountains
and passes, the files of `web/peaks`, made from GeoNames' `allCountries` data:
© GeoNames, under the same licence, and not covered by SkyDemonConnect's
Apache License 2.0 either. It is modified: reduced to the passes and the
highest mountain of each cell of a twentieth of a degree, to each one's name,
its position, rounded to a tenth of a minute of arc, its height and how many
names it has, in a format of SkyDemonConnect's own.
So is `web/cities.txt`, the names of larger cities, made from GeoNames'
`cities5000` data: reduced to the two largest cities of each degree by
degree, to each one's name and its position, rounded to 0.01 degrees.

GeoNames provides its data "as is", without warranty or any
representation of accuracy, timeliness or completeness.

`SkyDemonConnect.exe` and the source contain `internal/geoid/egm96.bin`,
the height of mean sea level above the WGS-84 ellipsoid, for the altitude
sent as GDL90. It is made of the geoid model EGM96 of the US National
Imagery and Mapping Agency (now the
[NGA](https://earth-info.nga.mil)) and NASA, which is in the public
domain, as [GeographicLib](https://geographiclib.sourceforge.io)
distributes it, reduced to a value for each degree, in whole metres.

`SkyDemonConnect.exe`, and `planner.wasm` of
[the planner in the browser](https://github.com/saschagrunert/skydemon-connect/blob/main/docs/web.md), contain the runtime and
standard library of [Go](https://go.dev), which they are built with, and
the planner's `wasm_exec.js` is Go's, unmodified, under Go's BSD-style
licence:

```text
Copyright 2009 The Go Authors.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

   * Redistributions of source code must retain the above copyright
notice, this list of conditions and the following disclaimer.
   * Redistributions in binary form must reproduce the above
copyright notice, this list of conditions and the following disclaimer
in the documentation and/or other materials provided with the
distribution.
   * Neither the name of Google LLC nor the names of its
contributors may be used to endorse or promote products derived from
this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

The source contains the font [Inter](https://rsms.me/inter/), version
4.1, unmodified, in `internal/plugin/screenshots/fonts`, with which the
pictures in `docs/images` are made. It is © The Inter Project Authors,
under the
[SIL Open Font License 1.1](https://openfontlicense.org), in `OFL.txt`
there, and is not covered by SkyDemonConnect's Apache License 2.0. The
planner in the browser shows its text in it too, and is published with
the font's files and that licence, `fonts/OFL.txt` beside its
`notice.txt`. The release zip contains neither the font nor the pictures.

The planner in the browser is published with `airports.txt`, made of the
lists of airports, their runways and radio aids of
[OurAirports](https://ourairports.com/data/) as it is built, reduced to
their codes, names, countries, positions and elevations, and the runways'
directions, lengths, displaced thresholds and surfaces. OurAirports put them
into the public domain, with no warranty of their accuracy. The source
contains none of them: the test data is made up.

That `airports.txt` also has the reporting points, the VORs and NDBs, the
airfields' frequencies and facts and the sectors of the flight information
services of [openAIP](https://www.openaip.net), © openAIP, under
[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/), so not for
commercial use, and not covered by SkyDemonConnect's Apache License 2.0. They
are fetched as the page is published, and modified: reduced to each point's
name, spelled letters to their initials, its position, rounded to 0.0001
degrees, and the codes of its airfields, with points beside each other of one
name joined; to each radio aid's ident, name and position, rounded to 0.001
degrees, or to its being in service where OurAirports has it, too; to the few
frequencies an airfield is called on, whether it asks for prior permission, has
parachutes, winches or runway lights, its kinds of fuel, its circuits on the
right, and how much of a runway is declared where that is less than OurAirports
has; and to each sector's station, frequency, limits and outline, with fewer
corners. openAIP gives no warranty for its data, which isn't for navigation. The
source contains none of it: the test data is made up.

And it has the waypoints of instrument flight, the radio aids, the airfields'
hours, runways and declared distances and the obstacles of Germany, of the
[data sets of DFS](https://aip.dfs.de/datasets/), © DFS Deutsche Flugsicherung
GmbH, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), not
covered by SkyDemonConnect's Apache License 2.0. They are fetched as the page
is published, and modified: reduced to the ident and the position, rounded to
0.0001 degrees, of each waypoint with a name of five letters, and to each VOR's
and NDB's ident, name, no longer all in capitals, and position, rounded to
0.001 degrees, or to its being in service where another list has it, too, to
each airfield's hours in a short form, without its remarks, to each runway's
number, or its length and surface, too, where another list lacks it, and how
much of it is declared where that is less than another list has, and to the
height above the sea of the highest obstacle in each hundredth of a degree,
rounded up to 100 ft, in the files of the ground. They come without a warranty.
The source contains none of them: the test data is made up.

The planner in the browser and the source contain the highest ground of
each cell of a twentieth of a degree, the files of `web/terrain`, produced
using Copernicus WorldDEM-90 © DLR e.V. 2010-2014 and © Airbus Defence and
Space GmbH 2014-2018 provided under COPERNICUS by the European Union and
ESA; all rights reserved. It is modified: reduced to the highest elevation of
each cell, rounded up to 100 ft, in a format of SkyDemonConnect's own. It is
not covered by SkyDemonConnect's Apache License 2.0, but by the
[licence of Copernicus DEM](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM),
which whoever passes these files on has to pass on, too. The organisations
in charge of the Copernicus programme by law or by delegation do not incur
any liability for any use of the Copernicus WorldDEM-90.

The planner in the browser is published with airspace of
[openAIP](https://www.openaip.net), the files of its `airspace`, © openAIP,
under [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/), as it
is built. It is modified: reduced to some kinds of airspace, their names,
limits and outlines, in a format of SkyDemonConnect's own. It is not covered
by SkyDemonConnect's Apache License 2.0, and comes with no warranty. The
source contains none of it: the test data is made up.

Once you added a forecast the planner shows weather data by
[Open-Meteo.com](https://open-meteo.com/), under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), of the models GFS
(NOAA), ICON-D2 and ICON-EU (DWD) and IFS (ECMWF), which the page
interpolates. Neither the page nor the source contains any of it.

On its maps the planner shows the chart of the open flightmaps association,
[openflightmaps.org](https://www.openflightmaps.org/), under the OFMA General
Users' License, with the ground of © OpenStreetMap contributors, under the
[Open Database License](https://www.openstreetmap.org/copyright), and elevation
data of NASA. It isn't certified, and never a primary source for navigation.
Neither the page nor the source contains any of it.

On the large one it shows the rain radar of the
[Deutscher Wetterdienst](https://www.dwd.de) (DWD), under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), see-through, else
unchanged. Neither the page nor the source contains any of it.

On its map of destinations it shows a map of the
[Deutscher Wetterdienst](https://www.dwd.de) (DWD), made with
[Natural Earth](https://www.naturalearthdata.com/), under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), darker at night, else
unchanged. The page contains none of it, the source a part, in
`docs/images/web/where-to-390.png`.

Its GAFOR there is calculated by SkyDemonConnect, and no official one, from data
of the weather model ICON-D2 of the
[Deutscher Wetterdienst](https://opendata.dwd.de/) (DWD), under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): modified, reduced to
a class, a ceiling, a visibility and a word of weather for each place and two
hours. The branch `gafor` of the source has it. The areas of Germany in
`web/gafor/places.json` are those of the DWD's brochure on the GAFOR, under the
same licence, with fewer corners; the routes of Austria and Switzerland are
drawn by SkyDemonConnect along the places that name them, with positions of
[GeoNames](https://www.geonames.org), under the same licence, and OurAirports,
in the public domain.

With a forecast it shows METARs and TAFs of the Aviation Weather Center of
NOAA, which are in the public domain, as [metars.eu](https://metars.eu/)
gives them. Neither the page nor the source contains any: those of the tests
are made up.

To a pilot who signed in with EasyVFR it shows the NOTAMs that its DYNAM Data
API has for that pilot, © EasyVFR, by
[NOTAMbriefing.com](https://notambriefing.com). Neither the page nor the source
contains any, and the page keeps none: those of the tests are made up.

SkyDemonConnect is not affiliated with or endorsed by Microsoft, SkyDemon
(Divelements Ltd), ForeFlight, Garmin, Working Title, TDS, Navigraph
(SimBrief), VATSIM, IVAO, BeyondATC, openAIP, GeoNames, OurAirports,
Open-Meteo, NOAA, ECMWF, NASA, DFS, DWD, Austro Control, skybriefing,
metars.eu, EasyVFR, open flightmaps, OpenStreetMap or the Copernicus
programme.
