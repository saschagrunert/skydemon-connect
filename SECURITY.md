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
  account. The route plugin of your G1000, G3000 and G3X Touch and the EFB
  app take routes, fuel and payload only from SkyDemonConnect: it
  installs its package with a random token, kept in the package's
  `skydemon-connect.json` and the same from then on, and each of its
  answers carries an HMAC-SHA256, made with the token, of a random
  number the request sent. So a program, or another Windows user's copy
  of SkyDemonConnect, that listens on `127.0.0.1:49080` in its place,
  e.g. while it doesn't run, can't hand them routes of its own: the MFD
  and the EFB app say that another program answers. So does a
  SkyDemonConnect from before the token, which proves nothing, while a
  newer one's package is installed, e.g. after going back to an older
  version, or with two versions sharing the packages folder: its routes
  aren't taken until it is updated, or the plugin's folder deleted while
  MSFS and SkyDemonConnect are closed. While SkyDemonConnect runs,
  Windows keeps other programs from listening there too; one that
  listens there first, or a port Windows keeps, keeps SkyDemonConnect
  from serving the routes, which its log and a balloon at the tray icon
  say after 45 seconds of trying again; it takes the port once free. A
  token that can't be read at the start is replaced by a new one, which
  the plugin MSFS runs then refuses until MSFS restarts: the log and a
  balloon say so too. This holds while the token stays secret: programs
  running as you can read it, and so can other Windows users where MSFS
  keeps its packages outside your user folder, e.g. on another drive, as
  `UserCfg.opt` tells. A package of that name SkyDemonConnect didn't
  install, e.g. a linked one, checks nothing. The random numbers come
  from the sim's browser engine, from `Math.random` where it offers
  nothing better, which a program that watched many of them could
  foresee. See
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
  still be swapped between that check and the write. Another user may
  also put a `SKYDEMON.gfp` of their own there first, which a copy not
  run as administrator can't replace, so that the GTN loads their route:
  the tray then warns of it.
- Run as administrator, it loads `SimConnect.dll` only if no other user
  of the PC may change it or its folder, e.g. by an access inherited from
  `C:\`.

- Unless **Updates** is off, it updates itself, see
  [Updates](docs/reference.md#updates). A minute after it starts and
  every six hours it asks GitHub's API (`api.github.com`) for this
  repository's latest release, or, on the Unstable channel, for its
  releases, to find the newest build of main, without a token, sending
  only `SkyDemonConnect/<version>` as its user agent. It downloads the
  zip, `SHA256SUMS` and `SHA256SUMS.sig` of that release from
  `github.com`, following redirects only to GitHub's own download hosts,
  all over HTTPS, and only of the size GitHub gives and a bound. Before
  it trusts anything in `SHA256SUMS`, it checks `SHA256SUMS.sig`, an
  Ed25519 signature of its exact bytes, against the public keys built
  into the app: on the Releases channel the stable key only, on the
  Unstable channel the stable or the unstable key. A release without the
  signature isn't installed until it has one; one whose signature
  doesn't match isn't installed, and the app says so once. It installs
  the zip only if its SHA-256 is the one the signed `SHA256SUMS` gives,
  and GitHub's own digest of the asset, where GitHub gives one; it holds
  `SkyDemonConnect.exe` and `SimConnect.dll`, and only names Windows
  extracts where they say, inside the folder; and its version is newer.
  The private keys are secrets of two GitHub environments: the stable
  one's only `v*` tags may use, the unstable one's only `main`; each
  signs in a job of its own that gets only `SHA256SUMS`. So write access
  to the repository's releases alone, e.g. a leaked token, can't ship an
  update: that takes a workflow run that the environments let use the
  key, from a `v*` tag, which only admins may push, or from `main`. A
  build of main signed with the unstable key is never installed on the
  Releases channel. The exe itself has no Authenticode signature, so the
  update doesn't check one with Windows' `WinVerifyTrust`. The build
  provenance that [Checking the
  download](README.md#checking-the-download) checks by hand isn't
  checked by the update. Builds of main on the Unstable channel are
  built by the same CI from every change merged into `main`, without a
  review of a release. The update replaces only the files the zip holds,
  in the exe's folder, and removes only files of the version before that
  the update before noted in its journal and the new zip lacks; it keeps
  the old ones until the new version runs, and puts them back if it
  doesn't.

How to check that a download is the one this repository built is in the
[README](README.md#checking-the-download).
