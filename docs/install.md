# Install

What the README's [Install](../README.md#install) leaves out. Updates by
themselves are in [Updates](reference.md#updates).

- [Windows warnings](#windows-warnings)
- [Checking the download](#checking-the-download)
- [Where to put it](#where-to-put-it)
- [Unstable builds](#unstable-builds)
- [Update and uninstall](#update-and-uninstall)

## Windows warnings

- **Not signed**: `SkyDemonConnect.exe` has no code signature, so its
  Properties show no Digital Signatures tab, see
  [Code signing policy](../README.md#code-signing-policy).
- **SmartScreen** asks first: choose More info → Run anyway. Unblocking
  the zip once it checks out, see
  [Checking the download](#checking-the-download), avoids that.
- **Microsoft Defender or another antivirus** may quarantine or delete
  `SkyDemonConnect.exe`, as it is new and unsigned. If the download
  checks out, restore it from quarantine (Windows Security: Virus &
  threat protection → Protection history). Then exclude
  SkyDemonConnect's folder, not the file, as updates unpack next to the
  exe (Virus & threat protection settings → Manage settings →
  Exclusions), if it holds nothing else; never Downloads.
- **Windows Firewall** may ask too. Either answer works: SkyDemonConnect
  only sends, and listens only on this PC, for its route plugin, its EFB
  app and the EFB page in your browser.
- **Controlled folder access** may block **Save route for MSFS**,
  **Import latest SimBrief plan** and the EFB app's **Create SkyDemon
  aircraft**, which write into Documents: in Windows Security, open
  Virus & threat protection → Manage ransomware protection → Allow an
  app through Controlled folder access, and add `SkyDemonConnect.exe`.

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

`SHA256SUMS.sig` is for SkyDemonConnect's own updates, which check it
before they install anything.

Once the zip checks out, you may right-click it → Properties → Unblock,
before you extract it. SmartScreen then doesn't ask when you start the exe.

## Where to put it

Extract the zip first: don't run the exe from inside it. The zip
contains `SimConnect.dll` from the MSFS 2024 SDK; see
[NOTICE.md](../NOTICE.md).

Put it in a folder in your own profile, e.g.
`%LOCALAPPDATA%\Programs\SkyDemonConnect\`, not directly under a drive,
e.g. `C:\` or `D:\`, where other users of the PC can change files. With
MSFS run as administrator this is needed, see
[Run as administrator](reference.md#run-as-administrator).

Explorer hides `AppData`: to open the folder again, type
`%LOCALAPPDATA%\Programs\SkyDemonConnect` in Explorer's address bar. To
start the exe from the Start menu, right-click it there and choose Pin to
Start.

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
Community folder once MSFS is closed, see
[Plugin updates and turning routes off](routes.md#plugin-updates-and-turning-routes-off).

To go back to an older version, set **Channel** in **Settings…** to
**Off**, choose **Quit** and close MSFS. Delete
`skydemon-connect-plugin` from the Community folder, where step 4 below
finds it: an older version doesn't replace a newer plugin. Then extract
the older zip into the same folder, replace the files, and start it.

To uninstall:

1. In **Settings…**, untick **Start with MSFS** and **Start with
   Windows**. Where the window says one is set up differently, runs
   another copy or is turned off, its box is unticked though an entry is
   there: tick it, choose OK, then untick it.
2. Choose **Quit**.
3. Delete SkyDemonConnect's folder.
4. Delete `skydemon-connect-plugin` from MSFS's Community folder, of
   each MSFS 2024 install, the Microsoft Store's and Steam's. The log
   names it (`route: MSFS plugin …`), and so does the line
   `InstalledPackagesPath` of `UserCfg.opt`, next to
   [`exe.xml`](reference.md#add-it-by-hand): the Community folder is
   inside the folder it names.
5. If you excluded its folder from your antivirus, remove that
   exclusion.

These can go too, if you don't want them any more:

- `%LOCALAPPDATA%\SkyDemonConnect`: the settings, the caches, the browser's
  profile of [the EFB page's window](efb.md#a-window-in-the-pcs-browser),
  in `EFB window`, and the cruise measured in your flights, which doesn't
  come back. Close that window first.
- `exe.xml.bak-skydemonconnect` and `exe.xml.prev-skydemonconnect` next
  to MSFS's `exe.xml`.
- `SkyDemonConnect` in your Documents folder: the plans
  [Save route for MSFS](flight-plans.md#flight-plans-for-msfs) saved, and
  the aircraft [Create SkyDemon aircraft](efb.md#create-skydemon-aircraft)
  made.
- In SkyDemon's Routes folder, `SimBrief.flightplan` and
  `SimBrief (your changes).flightplan`, `SimBrief (your changes 2).flightplan`
  and so on, see
  [Importing from SimBrief](simbrief.md#importing-from-simbrief), and the
  `SimBrief … .flightplan` routes earlier versions saved.
- With the [TDS GTNXi](avionics.md#the-tds-gtnxi): `SKYDEMON.gfp`, and
  `SKYDEMONP.gfp` of earlier versions, in `%PROGRAMDATA%\TDS\GTNXi\FPL`,
  and `%PROGRAMDATA%\TDS\GTNXi\user.wpt` if its comments start with
  `SDC`. The user waypoints you imported from it stay on the GTN, each
  with a comment starting with `SDC`: delete them there.
