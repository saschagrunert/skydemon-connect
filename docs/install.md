# Install

What the README's [Install](../README.md#install) leaves out: what
Windows may say about SkyDemonConnect, how to check the download, where
to put it, unstable builds, and updating by hand and uninstalling.
Updates by themselves are in [Updates](reference.md#updates).

- [Windows warnings](#windows-warnings)
- [Checking the download](#checking-the-download)
- [Where to put it](#where-to-put-it)
- [Unstable builds](#unstable-builds)
- [Update and uninstall](#update-and-uninstall)

## Windows warnings

- **Not signed**: `SkyDemonConnect.exe` has no code signature, so its
  Properties (right-click it) show no Digital Signatures tab, see
  [Code signing policy](../README.md#code-signing-policy).
- **SmartScreen** asks first: choose More info → Run anyway. Unblocking
  the zip once it checks out, see
  [Checking the download](#checking-the-download), avoids that.
- **Microsoft Defender or another antivirus** may quarantine or delete
  `SkyDemonConnect.exe`, as it is new and unsigned. Check the download
  first, see [Checking the download](#checking-the-download). If it
  checks out, restore it from quarantine (Windows Security: Virus &
  threat protection → Protection history). Then exclude
  SkyDemonConnect's folder, e.g. `%LOCALAPPDATA%\Programs\SkyDemonConnect`
  (Virus & threat protection settings → Manage settings → Exclusions), if
  it holds nothing else; never Downloads. Exclude the folder, not the
  file: updates unpack next to the exe.
- **Windows Firewall** may ask too. Either answer works: SkyDemonConnect
  only sends, and listens only for its route plugin and EFB app on this PC.
- **Controlled folder access** may block **Save route for MSFS**,
  **Import latest SimBrief plan**, new SimBrief plans imported by
  themselves and the EFB app's **Create SkyDemon aircraft**, which write
  into Documents: in Windows Security, open Virus & threat protection →
  Manage ransomware protection → Allow an app through Controlled folder
  access, and add `SkyDemonConnect.exe`.

> [!WARNING]
> **Smart App Control** on Windows 11 blocks unsigned apps, so it blocks
> SkyDemonConnect, and it also judges the DLLs they load, such as
> Microsoft's `SimConnect.dll`. The only way around it is to turn it off
> (Windows Security → App & browser control). Recent Windows 11 updates
> let you turn it back on there; on older ones, only reinstalling Windows
> does.

## Checking the download

To check that the zip is the one this repository's release workflow built
from the version's tag, run this, with the version, e.g. `v1.2.0`, for
`<version>` twice ([GitHub CLI](https://cli.github.com)):

```powershell
gh attestation verify SkyDemonConnect-<version>.zip -R saschagrunert/skydemon-connect --signer-workflow saschagrunert/skydemon-connect/.github/workflows/release.yml --source-ref refs/tags/<version>
```

Without the GitHub CLI, `SHA256SUMS` from the same release at least shows
that the download isn't broken: in PowerShell, in the folder of the zip,
run this and compare the hash with the zip's line in `SHA256SUMS`:

```powershell
Get-FileHash .\SkyDemonConnect-<version>.zip
```

`SHA256SUMS.sig` is for SkyDemonConnect's own
[updates](reference.md#updates), which check it before they install
anything; to check a download yourself, use `gh attestation verify`
above.

Once the zip checks out, you may right-click it → Properties → Unblock,
before you extract it. SmartScreen then doesn't ask when you start the exe.

## Where to put it

Extract the zip first: don't run the exe from inside it. The zip
contains `SimConnect.dll` from the MSFS 2024 SDK; see
[NOTICE.md](../NOTICE.md).

A folder in your own profile, e.g.
`%LOCALAPPDATA%\Programs\SkyDemonConnect\`, as the README's
[Install](../README.md#install) suggests, is safer than one directly
under a drive, e.g. `C:\` or `D:\`, where other users of the PC can
change files. With MSFS run as administrator it is needed: MSFS then
starts the exe as administrator, so whoever can change the exe or its
folder could have their own program run as administrator. From a folder
others can change, SkyDemonConnect run as administrator doesn't load
`SimConnect.dll`, doesn't update itself and writes its log to
`%LOCALAPPDATA%\SkyDemonConnect`, and **Start with MSFS** warns when you
tick it there, see
[Run as administrator](reference.md#run-as-administrator).

## Unstable builds

The newest commit on `main` is also published once it passed CI, as an
`unstable-…` pre-release, which the
[releases page](https://github.com/saschagrunert/skydemon-connect/releases)
often lists first: untested, for trying what's coming, not for flying.
Updates don't replace it with a release until the next one, as a build
of `main` counts as newer than the release before it.

## Update and uninstall

To update by hand, e.g. with updates off, choose **Quit**, extract the
new zip into the same folder and replace the files; if you extract it
elsewhere, tick **Start with MSFS** and **Start with Windows** again in
the new copy's **Settings…**. The new copy updates the plugin in MSFS's
Community folder when MSFS is closed, or as soon as it closes, see
[Plugin updates and turning routes off](routes.md#plugin-updates-and-turning-routes-off).

To uninstall:

1. In **Settings…**, untick **Start with MSFS** and **Start with
   Windows**. If the window says Start with MSFS is set up differently,
   or Start with Windows runs another copy or is turned off in Task
   Manager, its box is unticked though an entry is there: tick it and
   choose OK, then open **Settings…** again and untick it. Ticking puts
   this copy's entry in its place, turned on, which unticking removes.
2. Choose **Quit**.
3. Delete SkyDemonConnect's folder.
4. Delete `skydemon-connect-plugin` from MSFS's Community folder, from
   each one if you have MSFS from both the Microsoft Store and Steam (see
   below).
5. If you excluded its folder from your antivirus, remove that
   exclusion, see [Windows warnings](#windows-warnings).

These can go too, if you don't want them any more:

- `%LOCALAPPDATA%\SkyDemonConnect`, if it exists: the settings and the
  caches.
- The backups `exe.xml.bak-skydemonconnect` and
  `exe.xml.prev-skydemonconnect` next to MSFS's `exe.xml`.
- `SkyDemonConnect` in your Documents folder: in `Flight plans`, the
  plans [Save route for MSFS](flight-plans.md#flight-plans-for-msfs) saved, and
  in `Aircraft`, the aircraft
  [Create SkyDemon aircraft](efb.md#create-skydemon-aircraft) made.
- `SimBrief.flightplan`, the route
  [Import latest SimBrief plan](simbrief.md#importing-from-simbrief) saves
  in SkyDemon's Routes folder; `SimBrief (your changes).flightplan`,
  `SimBrief (your changes 2).flightplan` and so on, the copies of your
  changed route it keeps there as a newer plan replaces it, see
  [New plans by themselves](simbrief.md#new-plans-by-themselves); and the
  `SimBrief … .flightplan` routes earlier versions saved there.
- With the [TDS GTNXi](avionics.md#the-tds-gtnxi): `SKYDEMON.gfp`, and
  `SKYDEMONP.gfp` earlier versions wrote, in
  `%PROGRAMDATA%\TDS\GTNXi\FPL`, and
  `%PROGRAMDATA%\TDS\GTNXi\user.wpt`
  if its comments start with `SDC`, as it is then SkyDemonConnect's. The
  user waypoints you imported from it stay on the GTN, each with a
  comment starting with `SDC`: delete them there.

Each MSFS 2024 install, the Microsoft Store's and Steam's, has its own
Community folder. To find it, open its `UserCfg.opt` in Notepad:
`%LOCALAPPDATA%\Packages\Microsoft.Limitless_8wekyb3d8bbwe\LocalCache\UserCfg.opt`
(Store) or `%APPDATA%\Microsoft Flight Simulator 2024\UserCfg.opt` (Steam),
next to `exe.xml`. The line `InstalledPackagesPath` names a folder, e.g.
`D:\MSFS 2024\Packages`; the Community folder is inside it. The log names
the Community folder too (`route: MSFS plugin …`).
