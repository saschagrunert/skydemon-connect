# SimBrief

How a SimBrief plan becomes a SkyDemon route, and how your SkyDemon
route opens SimBrief's dispatch page. Filing on VATSIM is in
[Flight plans for VATSIM and MSFS](flight-plans.md); what goes to
SimBrief, and when, in
[What SkyDemonConnect exposes](https://github.com/saschagrunert/skydemon-connect/blob/main/SECURITY.md#what-skydemonconnect-exposes).

- [Importing from SimBrief](#importing-from-simbrief), with
  [the SID and the STAR](#the-sid-and-the-star),
  [new plans by themselves](#new-plans-by-themselves) and
  [checking it is the right plan](#checking-it-is-the-right-plan)
- [Planning in SimBrief](#planning-in-simbrief)

## Importing from SimBrief

**Import latest SimBrief plan** saves the plan you last generated in
SimBrief as a SkyDemon route, for a flight planned in SimBrief, e.g.
IFR, to fly with SkyDemon.

1. Once: choose **Settings…** in the tray menu and type your SimBrief
   username, or your numeric pilot ID, in **SimBrief user**.
2. Click **Import latest SimBrief plan** in the tray menu, or tap it on
   the EFB app's page **Plan**. A balloon, a box or the page says which
   plan it saved, how old it is and what it took.
3. Open `SimBrief.flightplan` in SkyDemon, from its Routes folder, or,
   on the ground, tap **Open in SkyDemon** on the page, or click the
   balloon or **Yes** in the box. With SkyDemon routes on, it is now the
   route the avionics and the EFB app get.

**Open in SkyDemon** is there only where Windows opens `.flightplan` files
with SkyDemon: if it isn't, right-click one in Explorer, choose **Open
with** and SkyDemon, for always, then import again.

The route has SimBrief's points, without those of the
[SID and the STAR](#the-sid-and-the-star), which the avionics add; its
altitude, with the changes on the way; its rules; your SkyDemon aircraft
of SimBrief's registration, with the cruise profile of your newest route
with it, else the one closest to SimBrief's airspeed and burn; SimBrief's
block fuel, payload and off-block time. Of several aircraft of that
registration and type, it takes the one whose maximum takeoff weight fits
that of the airframe you saved in SimBrief. SimBrief's alternate is set as
the route's alternate in SkyDemon. Where the fuel and payload are too heavy
for your SkyDemon aircraft, the text says so: change the load.

The text names the changes of altitude, e.g.
`Altitudes: FL60, FL70 from NVO, FL80 from SGB.` SkyDemon begins each at
its point, as SimBrief's route `… NVO/N0135F070 …` has it. Where the plan
contradicts itself, or a change can't be placed on the route, none is
taken, and the text says why: set them in SkyDemon.

In the G1000 and the G3000 the point is crossed at the altitude before.
Start the climb or the descent there yourself: VNAV flies no climb, and
begins a descent only so as to be down at the next point.

Without the points of the SID and the STAR, SkyDemon counts a shorter way
than SimBrief. Where it clearly is, the text has both, e.g.
`SimBrief plans 176 NM with the SID and STAR, the route has 151 NM.`
The [planner in the browser](web.md) counts the SID and the STAR, too.

To file such a plan on VATSIM, use SimBrief's own prefile: the imported
route has no airways, SID or STAR, so **File on VATSIM** would file DCT
between its points.

Each import replaces `SimBrief.flightplan`: to keep a plan, save it in
SkyDemon under another name (**Save As**). Where you changed the file in
SkyDemon, a newer plan keeps yours first as
`SimBrief (your changes).flightplan`, the next ones numbered, e.g.
`SimBrief (your changes 2).flightplan`: up to 5 of them, then the
oldest makes room, unless you saved it since. The same plan again asks before it
replaces yours. The EFB app's import needs SkyDemon routes on
and runs 6 times an hour at most; the tray's always works.

Close `SimBrief.flightplan` in SkyDemon before you import: left open,
SkyDemon still has the route the file held before, and may save it over
the plan. The EFB app's page **Plan** then says so, and once a
notification, or without MSFS a balloon: close it, then import again.

The exact rules: [SimBrief's import](rules.md#simbriefs-import) and
[SimBrief's files](rules.md#simbriefs-files).

### The SID and the STAR

You load the SID and the STAR in the avionics; the G3X Touch has none to
load. Those SimBrief planned for an IFR flight are on the EFB app's page
**Plan**, below the route's distance and time, each with its first and
last point and its runway, under `SimBrief planned`, e.g.
`SID LAVAA5 via AAAAA to BBBBB · runway 10R` and
`STAR HELNS5 via SEA to CCCCC · runway 16L`. In the avionics, choose the
runway and the transition that go so, and check the points there: the SID
ends at BBBBB, the route's first point, and the STAR starts at SEA, its
last. Where the plan names only one of the two, the other's line is its
runway, e.g. `Arrival runway 16L`.

A point no chart shows, e.g. a runway or `D261H`, isn't named: then it is
`SID LAVAA5 to BBBBB`, or `SID LAVAA5` alone. So it is for the STAR.

With avionics that don't tell their flight plan, e.g. a TDS GTNXi, the
page **Flight** has their points too, and follows along, see
[The SID and the STAR without the avionics' plan](efb.md#the-sid-and-the-star-without-the-avionics-plan).

Once you loaded one in the G1000 or the G3000, the line below says what
they have: `Avionics: the same`, or, where its name, transition or runway
is another, in full, e.g. `Avionics: SID LAVAA6 to BBBBB · runway 28L`.
The number in the name may differ as SimBrief and the sim have navigation
data of different AIRAC cycles. `Avionics: the same, no runway` says what
the avionics don't have yet. It is no warning, as ATC may clear you for
another.

<img src="images/efb/procedures-plan-936.png" width="420"
alt="The EFB app's page Plan: below SimBrief planned the SID TESTA1N via
TESTU to TESTA, runway 29, and below it Avionics: the same; the STAR TESTO2B
via TESTO to TESTE, runway 26, and below it Avionics: STAR TESTO3B via
TESTO, runway 26; below the fuel and payload Takeoff and landing at EDKB,
EDFE and the alternate EDFZ">

They are SimBrief's plan, not a clearance: ATC or the ATIS may give you
others. They stay as you change the route in SkyDemon, as long as it
flies IFR from the same start to the same destination, also after
SkyDemonConnect starts anew; a plan saved under another name doesn't have
them. A plan imported with an earlier version shows them, or their points,
once you import it again.

If you plan the flight anew and SkyDemon saves the older plan, still
open, over the new one, the page shows none: import again. It tells the
older plan by the points only one of the two has, so it also shows none
once you swap the new plan's own points for one only the older one has,
or, where the new plan only leaves points out, put all of them back.
Where the new plan only adds points to the older one's, or has the same,
it shows the new plan's.

### New plans by themselves

With your SimBrief user set up, a new plan you generate comes in by
itself: within a minute or so while MSFS runs, or after the landing if
you fly, and within about 5 minutes without MSFS. The EFB app says so, or
without MSFS a balloon, on which a click opens the plan in SkyDemon.

A plan older than the route you last saved in SkyDemon doesn't, nor one
you made from your SkyDemon route, see
[Planning in SimBrief](#planning-in-simbrief): **Import latest SimBrief
plan** brings it in, and later ones of that route then come in too. One
that starts at another airport than you stand at in MSFS, e.g. of your
next flight, waits until you are there or in no flight, so that the
avionics keep the route you are about to fly.

> [!NOTE]
> SimBrief asks apps to fetch a plan only when you click, and may block
> SkyDemonConnect for asking by itself. Then **Import latest SimBrief
> plan** may fail too. To have it ask only when you click or tap, untick
> **Import new SimBrief plans** in **Settings…**.

### Checking it is the right plan

A text that starts with `Check it is the plan you want: …` says why it
may not be, see [the rules](rules.md#simbriefs-import): check it.

If a value in the log's line `simbrief: plan … as read: …` differs from
SimBrief's own plan, please
[report it](https://github.com/saschagrunert/skydemon-connect/issues/new/choose)
with that line.

## Planning in SimBrief

1. Click **Plan in SimBrief…** in the tray menu, or tap **Plan in
   SimBrief** in the EFB app: SimBrief's dispatch page opens in your
   usual browser, filled in with your SkyDemon route, its alternate, aircraft,
   load, altitude, rules and departure time.
2. Sign in to your own SimBrief (Navigraph) account there if asked,
   check the plan and press Generate.

Of a file of [several routes](routes.md#routes-with-several-landings),
pick one: in the tray menu **Plan in SimBrief** is then a submenu, in
the EFB app's page **Plan** in the row below the route. The avionics keep the
route handed out until you [pick that](routes.md#routes-with-several-landings)
too.

The plan generated stays in SimBrief, e.g. for BeyondATC or Navigraph
Charts (Flights → Import from SimBrief): your SkyDemon route stays the
one the avionics get. For BeyondATC, see also
[VFR with BeyondATC](flight-plans.md#vfr-with-beyondatc). To fly
SimBrief's plan instead, use **Import latest SimBrief plan**. But where
you change the departure or destination on SimBrief's page, or it opened
with neither, the plan [comes in by itself](#new-plans-by-themselves).

Where the altitude changes on the way, the page gets the changes in the
route, e.g. `NVO/F070`, but only if all are to flight levels, and the
first leg is at the route's own altitude, or at the highest where no leg is
at the route's own: else SimBrief gets that one for the whole route, as the
log says. So it does where the link would be too long with them. SimBrief
ignores a change during its climb or after its top of descent.

SimBrief plans the rest, e.g. the reserves, or an alternate where the
route has none, and may change the altitude: check the page. Import a
plan made with your own SimBrief airframe once, so that the page selects
that airframe from then on and keeps the route's values. To file a route
planned in SkyDemon on VATSIM, use **File on VATSIM** rather than
SimBrief's prefile: it has your SkyDemon aircraft's equipment and times.

The exact rules: [Plan in SimBrief](rules.md#plan-in-simbrief).
