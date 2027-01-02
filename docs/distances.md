# Takeoff and landing distances

The [EFB app](efb.md) and [the planner in the browser](web.md) work out how
much of a runway you need for the takeoff and for the landing, over 50 ft,
and compare it with what is there. It is a guide: your handbook and the AIP
decide.

## What counts

The figure is the handbook's for the weight, the pressure altitude and the
temperature. Where the handbook has none for the rest, these general rules
add to it, in this order:

- **Altitude**: 10 % for each 1,000 ft up to 1,000 ft, 13 % up to 3,000 ft,
  18 % above.
- **Temperature**: 1 % for each °C above the standard temperature.
- **Wind**: half of a headwind, one and a half times a tailwind. Without a
  figure for it a headwind takes nothing off, and a tailwind adds 10 % for
  each 2 kt. Above 10 kt from behind, so counted, there is no figure. The
  DA40 NG's handbook has it counted already.
- **Grass**: 20 %. Gravel, earth, sand and a surface that isn't known count
  as grass.
- **Slope**: 10 % for each 1 % uphill at takeoff or downhill at landing. Above
  3 % there is no figure. A slope that helps takes nothing off.
- **Wet**: 20 % on grass, and 15 % for a landing on a paved runway. **Water
  or slush** 30 %, **wet snow** 50 %, **dry snow** 25 %. For a takeoff on a
  wet paved runway there is no figure: a dry one counts, and it says so.

The result goes up to the next 10 m. **Advised** is 1.33 times that for a
takeoff and 1.43 times for a landing.

A takeoff has the whole runway, a landing only what is past a displaced
threshold. Of several runways it is the one you pick, else that of the
approach [loaded in the avionics](efb.md#takeoff-and-landing), else
SimBrief's, else the one the wind favours, else the longest. Of its two ends
it is then the one with more of the wind from ahead, else the one that needs
more, as the wind may be from there.

Beyond the handbook's last weight, altitude or temperature there is no
figure. Below its first ones, the first counts. What isn't known is named
beside the figure, with what counts in its place: no wind, 1013 hPa, the
maximum weight.

For a temperature that isn't known you see what 15 °C and what 30 °C need,
e.g. **needs 530–590 m**. All else goes by 30 °C: the drawing, what is left
and advised, and each line of the sum. Where both need the same it is one
figure, and none where 30 °C is beyond the handbook.

## The handbooks

| Aircraft      | From                               | Flaps at takeoff | Flaps at landing | Added                     |
| ------------- | ---------------------------------- | ---------------- | ---------------- | ------------------------- |
| DA40-180, XLT | revision 10                        | T/O              | LDG              | 13 % takeoff, 6 % landing |
| DA40 D        | revision 5                         | T/O              | LDG              | 1 % landing               |
| DA40 NG       | an unchecked copy of revision 3    | T/O              | LDG              |                           |
| DA20-A1       | amendment 5                        | T/O, short field | LDG              | 4 % takeoff               |
| A36TC         | revision A13                       | up               | 30               | 3 % takeoff, 1 % landing  |
| Cessna 172S   | original issue                     | 10, short field  | full             |                           |
| Cessna 182T   | revision 3, landing up to 1,338 kg | 20, short field  | full             |                           |
| Cessna T182T  | an unchecked copy                  | 20, short field  | full             |                           |
| Cessna 172N   | an unchecked copy of two figures   | up, short field  | full             |                           |

- **An unchecked copy** was copied by others, and nobody compared it with the
  handbook yet: do so before you trust it, or enter your own.
- The A36TC and the Cessnas land with the brakes full on, the Cessnas as on a
  short field.
- The A36TC's are without tip tanks and end at 1,656 kg. One with tip tanks
  that may weigh more, up to 1,830 kg, has them up to 1,656 kg. Its landing is
  shorter at 1,656 than at 1,451 kg, as in the handbook's chart.
- The DA40-180's revision 4 has longer distances than revision 10: hence
  what is added. For the others that is for reading a chart.
- The Cessna 182T's landing at 1,000 ft and 0 °C is printed as 1,265 ft,
  less than at sea level. 1,335 ft counts, also for the T182T.
- The Cessna 172N's are one figure each, at sea level, the longer of two
  copies. The rules above count for the rest.

### The speeds

The EFB app shows them [ahead of the takeoff and the
landing](efb.md#takeoff-and-landing), and [the flight summed
up](efb.md#the-flight-summed-up) measures yours by them. In KIAS, to rotate
at:

| Aircraft      | Flaps up                      | Flaps set                                    |
| ------------- | ----------------------------- | -------------------------------------------- |
| DA40-180, XLT |                               | 59                                           |
| DA40 D        |                               | 49 at 850 kg, 55 at 1,000 kg, 59 at 1,150 kg |
| DA20-A1       |                               | 51 to 57                                     |
| A36TC         | 67 at 1,270 to 74 at 1,656 kg | 57 at 1,270 to 68 at 1,656 kg                |
| Cessna 172S   | 55                            | 44 to 55 at 998 kg, 51 to 55 at 1,157 kg     |
| Cessna 182T   | 50 to 60                      | 42 to 60 at 1,043 kg, 49 to 60 at 1,406 kg   |

On final, with the flaps of the landing above, over 50 ft:

| Aircraft      | On final                                                           |
| ------------- | ------------------------------------------------------------------ |
| DA40-180, XLT | 58 at 850 kg, 63 at 1,000, 67 at 1,092, 71 at 1,150, 73 at 1,200   |
| DA40 D        | 58 at 850 kg, 63 at 1,000, 67 at 1,092, 71 at 1,150                |
| DA20-A1       | 57                                                                 |
| A36TC         | 74 at 1,270 kg, 77 at 1,361, 78 at 1,451, 77 at 1,542, 76 at 1,656 |
| Cessna 172S   | 60 to 70                                                           |
| Cessna 182T   | 60 to 70                                                           |

Between two weights it is in proportion. The others have none yet.

An aircraft is known by its type, fuel and maximum weight in SkyDemon. A
Cessna, an A36TC and a DA40-180 of up to 1,150 kg also need it in their
name, e.g. `182T`.

## Your own figures

For any aircraft you can enter your own: the distance over 50 ft at the
maximum weight, at sea level and 15 °C, without wind, on a dry, level and
paved runway. Each takes the place of the handbook's, and the general rules
above count for the rest. A lower weight takes nothing off.

## What isn't counted

Other flaps than the table's, or a takeoff or landing not flown as it says:
both need more. Without flaps the Cessna 182T's landing is 40 % longer, and
the DA40 D's takes 916 m instead of 744 m.

Declared distances, such as the LDA: neither MSFS nor OurAirports, whose
runways the planner has, tells them. OurAirports lacks some displaced
thresholds, too: the planner then counts the whole runway for the landing.
A takeoff counts the part before a displaced threshold, as with arrows on it.
With chevrons, a blast pad or an overrun, or with crosses it may not be used,
and OurAirports' lengths may have such parts: nothing tells them apart. Enter
a shorter runway of your own then, for the landing there without its number:
with it, what is before the displaced threshold is off that length, too. Nor
does either tell of
a shorter takeoff run or landing distance the AIP publishes. Check all of
it in the AIP, which decides.

Obstacles higher than 50 ft, long or soft grass, gusts, which the planner
shows beside the wind that counts, and the state of the engine, the tyres and
the brakes.
