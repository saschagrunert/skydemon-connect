# Third-party files

The release zip contains `SimConnect.dll`, unmodified, from the Microsoft
Flight Simulator 2024 SDK. It is Microsoft's, under the SDK license in
`MSFS SDK EULA.pdf`, and is not covered by SkyDemonConnect's Apache License
2.0. It is included only so that SkyDemonConnect works without installing the
SDK.

`SimConnect.dll` needs the Microsoft Visual C++ 2015-2022 runtime (x64),
which most PCs that run MSFS already have; otherwise install
[`vc_redist.x64.exe`](https://aka.ms/vs/17/release/vc_redist.x64.exe) from
Microsoft.

With an API key of the user's own, SkyDemonConnect fetches names of
airports, navaids and reporting points from [openAIP](https://www.openaip.net)
while it runs, by country, see
[Names from openAIP](docs/routes.md#names-from-openaip). That data is
© openAIP, under openAIP's licence, CC BY-NC 4.0 (to be confirmed on
openaip.net), and is not covered by SkyDemonConnect's Apache License 2.0.
Neither the release zip nor the source contains any of it: the test data
is made up.

The release zip also contains `places.bin.gz`, made from the `cities500`
data of [GeoNames](https://www.geonames.org) when the release is built,
which names the towns of SkyDemon's routes, see
[Town names from GeoNames](docs/routes.md#town-names-from-geonames). That
data is © GeoNames, [www.geonames.org](https://www.geonames.org), under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), and is not
covered by SkyDemonConnect's Apache License 2.0. It is modified: reduced to
each place's name, on one line and cut to 40 characters, its position,
rounded to 0.00001 degrees, its country and its kind (an administrative
seat, a part of a place, or another), in a format of SkyDemonConnect's
own. For a route with towns, SkyDemonConnect also downloads GeoNames'
lists of the towns' countries, e.g. `AT.zip`, and keeps their populated
places, modified alike, on that PC: the same data, under the same
licence. The source contains none of it: the test data is made up.
GeoNames provides its data "as is", without warranty or any
representation of accuracy, timeliness or completeness.

SkyDemonConnect is not affiliated with or endorsed by Microsoft, SkyDemon
(Divelements Ltd), ForeFlight, openAIP or GeoNames.
