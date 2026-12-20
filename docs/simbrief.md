# SimBrief

How a SimBrief plan becomes a SkyDemon route, and how your SkyDemon
route opens SimBrief's dispatch page. Filing on VATSIM is in
[Flight plans for VATSIM and MSFS](flight-plans.md); what goes to
SimBrief, and when, in
[What SkyDemonConnect exposes](https://github.com/saschagrunert/skydemon-connect/blob/main/SECURITY.md#what-skydemonconnect-exposes).

- [Importing from SimBrief](#importing-from-simbrief), with
  [new plans](#new-plans) and
  [checking it is the right plan](#checking-it-is-the-right-plan)
- [Planning in SimBrief](#planning-in-simbrief)

## Importing from SimBrief

**Import latest SimBrief plan** saves the plan you last generated in
SimBrief as a SkyDemon route, for a flight planned in SimBrief, e.g.
IFR, to fly with SkyDemon.

1. Once: choose **Settings…** in the tray menu and type your SimBrief
   username, or your numeric pilot ID, in **SimBrief user**.
2. Click **Import latest SimBrief plan** in the tray menu, or tap it on
   the EFB app's card **Plan**. A balloon, a box or the card says which
   plan it saved, how old it is and what it took.
3. Open `SimBrief.flightplan` in SkyDemon, from its Routes folder. With
   SkyDemon routes on, it is now the route the avionics and the EFB app
   get.

The route has SimBrief's points, without those of the SID and the STAR,
which the avionics add; its altitude and rules; your SkyDemon aircraft
of SimBrief's registration, with a cruise profile; SimBrief's block
fuel, payload and off-block time. SimBrief's alternate is a second route
in the file, for SkyDemon: the avionics never get it.

Each import replaces `SimBrief.flightplan`: to keep a plan, save it in
SkyDemon under another name (**Save As**). Where you changed the file in
SkyDemon, a newer plan keeps yours first as
`SimBrief (your changes).flightplan`, and the same plan again asks
before it replaces yours. The EFB app's import needs SkyDemon routes on;
the tray's always works.

The exact rules: [SimBrief's import](rules.md#simbriefs-import) and
[SimBrief's files](rules.md#simbriefs-files).

### New plans

SkyDemonConnect asks SimBrief for your plan only when you click or tap,
never by itself, as SimBrief asks of apps. So once you generated a plan,
bring it in:

- **Import latest SimBrief plan** imports your latest plan, whichever
  it is.
- **Check SimBrief now** in the tray menu imports it only if it is
  [new](rules.md#check-simbrief-now), e.g. not made by **Plan in
  SimBrief**. In flight, it waits until you are back on the ground. A
  balloon says what it found.

After a request that failed, e.g. offline, click again.

### Checking it is the right plan

A text that starts with `Check it is the plan you want: …` says why it
may not be, see [the rules](rules.md#simbriefs-import): check it.

If a value in the log's line `simbrief: plan … as read: …` differs from
SimBrief's own plan, please
[report it](https://github.com/saschagrunert/skydemon-connect/issues/new/choose)
with that line.

## Planning in SimBrief

1. Click **Plan in SimBrief…** in the tray menu, or tap **Plan in
   SimBrief** in the EFB app: SimBrief's dispatch page opens in the PC's
   browser, filled in with your SkyDemon route and its aircraft, load,
   altitude, rules and departure time.
2. Sign in to your own SimBrief (Navigraph) account there if asked,
   check the plan and press Generate.

Of a file of [several routes](routes.md#routes-with-several-landings),
pick one: in the tray menu **Plan in SimBrief** is then a submenu, in
the EFB app a row below its buttons. The avionics keep the route handed
out.

The plan generated stays in SimBrief, e.g. for BeyondATC or Navigraph
Charts (Flights → Import from SimBrief): **Check SimBrief now** doesn't
import it, so your SkyDemon route stays the one the avionics get. To fly
SimBrief's plan instead, use **Import latest SimBrief plan**.

SimBrief plans the rest, e.g. the alternate and the reserves, and may
change the altitude: check the page. Import a plan made with your own
SimBrief airframe once, so that the page selects that airframe from then
on and keeps the route's values. To file on VATSIM, use **File on
VATSIM** rather than SimBrief's prefile: it has your SkyDemon aircraft's
equipment and times.

The exact rules: [Plan in SimBrief](rules.md#plan-in-simbrief).
