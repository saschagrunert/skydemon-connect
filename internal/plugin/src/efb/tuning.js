  // ---- A tap on a frequency ----------------------------------------------

  // The standby radios a tap on a frequency of the page tunes, by the
  // attribute's word, see freqsHtml: a voice frequency COM1's, recorded
  // weather's COM2's, as the cockpit set-up has it, else, without a COM2,
  // that of the word without, and a VOR's NAV1's, never an active one, so
  // that nothing changes under the pilot. The events and their Hz as the
  // cockpit set-up's, see comSteps.
  /** @type {Record<string, { key: string, event: string, available: string, radio: string, min: number, max: number, text: (mhz: number) => string, without?: string }>} */
  const TAPPED_RADIOS = {
    com: {
      key: "com1s",
      event: "K:COM_STBY_RADIO_SET_HZ",
      available: "COM AVAILABLE:1",
      radio: "COM1",
      min: COM_MIN_MHZ,
      max: COM_MAX_MHZ,
      text: comText,
    },
    atis: {
      key: "com2s",
      event: "K:COM2_STBY_RADIO_SET_HZ",
      available: "COM AVAILABLE:2",
      radio: "COM2",
      min: COM_MIN_MHZ,
      max: COM_MAX_MHZ,
      text: comText,
      without: "com",
    },
    nav: {
      key: "nav1s",
      event: "K:NAV1_STBY_SET_HZ",
      available: "NAV AVAILABLE:1",
      radio: "NAV1",
      min: NAV_MIN_MHZ,
      max: NAV_MAX_MHZ,
      text: navText,
    },
  };

  /**
   * What the last tap on a frequency did: of, the frequency, as freqsHtml
   * names it, e.g. "com 118.755"; text, what to say of it; warn, whether
   * the aircraft didn't take it.
   * @typedef {{ of: string, text: string, warn: boolean }} Tuned
   */

  /**
   * Tunes a frequency tapped on the page, see freqsHtml, into the standby
   * of its radio, see TAPPED_RADIOS, reads it back, and says so in
   * tuned for TUNED_SHOWN_MS, null else. The newest tap's is said.
   */
  class Tuner {
    /**
     * @param {CockpitSetup} setup the app's, whose read again and set
     * again leave what the pilot tapped, see CockpitSetup.takeOwn.
     */
    constructor(setup) {
      this.setup = setup;
      this.tuned = /** @type {Subject<Tuned | null>} */ (
        sdk.Subject.create(null)
      );
      // taps counts the taps, and newest is each radio's last, by key.
      this.taps = 0;
      /** @type {Map<string, number>} */
      this.newest = new Map();
    }

    /**
     * Tunes of, the frequency tapped, e.g. "com 118.755". Never fails.
     * @param {string} of
     */
    async tune(of) {
      const [kind, value] = of.split(" ");
      let r = TAPPED_RADIOS[kind];
      const mhz = Number(value);
      if (!r || !(mhz >= r.min && mhz < r.max)) {
        return;
      }
      if (r.without && !SimVar.GetSimVarValue(r.available, "bool")) {
        r = TAPPED_RADIOS[r.without];
      }
      const tap = ++this.taps;
      this.newest.set(r.key, tap);
      /** @type {(text: string, warn: boolean) => void} */
      const say = (text, warn) => {
        console[warn ? "error" : "log"]("[SkyDemonConnect] tapped: " + text);
        if (tap === this.taps) {
          this.tuned.set({ of, text, warn });
          setTimeout(() => {
            if (tap === this.taps) {
              this.tuned.set(null);
            }
          }, TUNED_SHOWN_MS);
        }
      };
      const what = r.radio + " standby " + r.text(mhz);
      const notTaken = what + " not taken: tune it on the radio";
      try {
        if (!SimVar.GetSimVarValue(r.available, "bool")) {
          say("This aircraft has no " + r.radio, true);
          return;
        }
        this.tuned.set({ of, text: what + "…", warn: false });
        /** @type {SetupStep} */
        const s = {
          key: r.key,
          want: mhz,
          // In whole kHz, as the set-up's.
          set: keySetter(r.event, "Hz", Math.round(mhz * 1000) * 1000),
          group: "",
          part: "",
          label: r.radio + " STBY",
          keeper: "radio",
          what,
          text: r.text,
          line: what,
          notTaken,
        };
        const before = { [r.key]: setupVar(r.key) };
        const active = radioSide(r.key);
        const giveBack = this.setup.takeOwn(r.key, mhz);
        const [read] = setAndRead([s], () => true, readBacks());
        const { got, side } = await read;
        if (
          !stillSet(s, got) &&
          side !== undefined &&
          stillSet(s, side) &&
          side !== active
        ) {
          say(r.radio + " " + r.text(mhz) + ", flipped by you", false);
          return;
        }
        const text = readStep(s, before, got);
        if (s.result === "not") {
          giveBack();
        }
        if (tap !== this.newest.get(r.key)) {
          // The radio holds the next one by now, whatever it took.
          console.log(
            "[SkyDemonConnect] tapped: " + what + ", replaced by the next tap",
          );
          return;
        }
        say(text, s.result !== "set");
      } catch (e) {
        console.error("[SkyDemonConnect] tapped: " + errorText(e));
        say(notTaken, true);
      }
    }
  }
