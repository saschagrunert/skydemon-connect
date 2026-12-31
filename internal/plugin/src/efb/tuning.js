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
   * the aircraft didn't take it; and, for the page, on, what the radios have,
   * see SkyDemonConnectView.tunedNow, of "" without a tap.
   * @typedef {{ of: string, text: string, warn: boolean, on?: Radios | null }} Tuned
   */

  /**
   * What the radios have, com and nav, by their numbers from 1 on: each one's
   * active frequency and that on standby, as the page shows them, "" for
   * none.
   * @typedef {{ com: [active: string, standby: string][], nav: [active: string, standby: string][] }} Radios
   */

  /**
   * What the aircraft's radios have now, see Radios. UNCONFIRMED in the sim:
   * that every aircraft keeps them; the page then marks no button, as before
   * a tap.
   * @returns {Radios}
   */
  function radiosNow() {
    /** @type {(kind: string, text: (mhz: number) => string) => [string, string][]} */
    const read = (kind, text) =>
      [1, 2].map((n) => {
        const has = SimVar.GetSimVarValue(
          kind.toUpperCase() + " AVAILABLE:" + n,
          "bool",
        );
        const shown = (/** @type {string} */ key) => {
          const mhz = has ? Number(setupVar(key)) : 0;
          return mhz > 0 ? text(mhz) : "";
        };
        return [shown(kind + n), shown(kind + n + "s")];
      });
    return { com: read("com", comText), nav: read("nav", navText) };
  }

  /**
   * The radio of on that has the frequency of, as Tuner.tune takes it: its
   * number, and whether it is active there or on standby; one where it is
   * active first. null for none. A COM radio has it where it tunes the same,
   * see sameComFrequency: one of 25 kHz steps reads 121.850 for the channel
   * 121.855, and the tap counts that as set.
   * @param {string} of
   * @param {Radios | null | undefined} on
   */
  function radioWith(of, on) {
    const [kind, value] = of.split(" ");
    const nav = kind === "nav";
    const radios = on ? (nav ? on.nav : on.com) : [];
    /** @type {(text: string) => boolean} */
    const has = (text) =>
      nav
        ? text === value
        : text !== "" && sameComFrequency(Number(text), Number(value));
    for (const side of [0, 1]) {
      const i = radios.findIndex((r) => has(r[side]));
      if (i >= 0) {
        return { radio: i + 1, active: side === 0 };
      }
    }
    return null;
  }

  /**
   * The radio that tuned, the last tap, put of on standby, as radioWith tells
   * it: at once, and in an aircraft that doesn't tell its frequencies. null
   * for none.
   * @param {string} of
   * @param {Tuned | null | undefined} tuned
   */
  function radioTuned(of, tuned) {
    const m =
      tuned && tuned.of === of && !tuned.warn
        ? /^(?:COM|NAV)(\d) /.exec(tuned.text)
        : null;
    return m && { radio: Number(m[1]), active: false };
  }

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
