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

SkyDemonConnect is not affiliated with or endorsed by Microsoft, SkyDemon
(Divelements Ltd), ForeFlight or openAIP.
