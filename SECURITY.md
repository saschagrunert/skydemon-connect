# Security

## Reporting a vulnerability

Please report security problems privately, not in a public issue:

1. On the repository's
   [Security tab](https://github.com/saschagrunert/skydemon-connect/security),
   choose **Report a vulnerability**. This is GitHub's private
   vulnerability reporting.
2. If that isn't offered, open an
   [issue](https://github.com/saschagrunert/skydemon-connect/issues/new)
   that only asks for a private contact, without any details of the
   problem.

Say what is affected, how to reproduce it and which version you used. The
report stays private while it is looked into. Fixes come in a new
release, so please check with the latest one.

## What SkyDemonConnect exposes

- It sends UDP messages with your aircraft's position, attitude and the
  traffic around it, by default to this PC and to the broadcast address of
  each local network. Anyone on those networks can read them.
- It serves the route last saved in SkyDemon, with the names of your
  user waypoints on it from SkyDemon's `Waypoints` folder, on
  `http://127.0.0.1:49080`, on this PC only. Web pages in a browser can't
  read the route or open the forms: a page can make the browser ask for
  the route, but the browser keeps the answer from it, and a page's
  request to open a form is refused. Any program on the PC, and any MSFS
  package, can read the route and ask SkyDemonConnect to open VATSIM's
  flight plan form or SimBrief's
  dispatch page, the only pages it ever opens, in the browser. The plan
  is in the page's link: opening it sends the plan, e.g. the route, the
  callsign, the aerodromes and the off-block time, to the site opened,
  VATSIM or SimBrief (Navigraph's). Nothing is filed or planned until you
  do it there, logged in to VATSIM or signed in to your own SimBrief
  account. A program, or another Windows user's copy of SkyDemonConnect,
  that listens on `127.0.0.1:49080` first can hand routes of its own to
  your G1000, G3000, G3X Touch and EFB app as if they were yours: the
  avionics load them at their start, and the EFB app offers their fuel
  and payload under **Load fuel and payload**. While SkyDemonConnect
  runs, the only sign is a line in its
  log that another copy serves the routes; while it doesn't, there is
  none. See
  [How the route gets there](docs/routes.md#how-the-route-gets-there).
- Only when you click **Import latest SimBrief plan**, it sends your
  SimBrief username or pilot ID, from `simbrief-user.txt`, to SimBrief
  (`www.simbrief.com`), gets your latest plan back and saves it in
  SkyDemon's Routes folder, never over a file it didn't write or that
  changed since, which it tells by its own record in
  `%LOCALAPPDATA%\SkyDemonConnect\simbrief-written.json`. See
  [Importing from SimBrief](docs/routes.md#importing-from-simbrief).
- It changes MSFS's `exe.xml` for **Start with MSFS**, keeping backups,
  with `-auto` alone, and installs its package in MSFS 2024's Community
  folder. Its settings, the SimBrief user and the openAIP key are in
  `%LOCALAPPDATA%\SkyDemonConnect`, in plain text, which programs
  running as you can read; the key is never in the settings file or the
  log.
- Only with an openAIP API key set up, it asks openAIP for the data of
  the countries the route's points are in, by their codes, with the key,
  see [Names from openAIP](docs/names.md#names-from-openaip).
- It names the route's towns from `places.bin.gz` next to the exe, and,
  only for a route with towns, from the lists of the towns' countries,
  which it downloads from GeoNames (`download.geonames.org`), sending
  only each country's code, e.g. `AT.zip`, no key, position or route,
  and keeps in `%LOCALAPPDATA%\SkyDemonConnect\geonames`, see
  [Town names from GeoNames](docs/names.md#town-names-from-geonames).
- With the TDS GTNXi installed, it writes the route to
  `%PROGRAMDATA%\TDS\GTNXi\FPL`, a folder other users of the PC can read.
  When it runs as administrator, e.g. started by MSFS run as
  administrator, or can't tell whether it does, it writes there only if,
  checked before each write, no folder on the way is a link, such as a
  junction, and the folders below `%PROGRAMDATA%` belong to
  Administrators, SYSTEM or you, so that another user can't lead the file
  elsewhere. A folder whose permissions let other users change it could
  still be swapped between that check and the write.

How to check that a download is the one this repository built is in the
[README](README.md#checking-the-download).
