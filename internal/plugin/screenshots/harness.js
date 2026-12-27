/**
 * The stand-ins for the EFB's globals that the EFB app's script needs, in
 * Chromium, for the screenshots of its page: see render.js.
 *
 * Unlike jstest's, which run the script in node, these build the page of
 * real elements, so that Chromium lays it out as the EFB would: the
 * avionics framework's FSComponent makes elements, its Subject tells its
 * subscribers, SimVar answers with the values of the state shown, and
 * MagVar gives one variation everywhere. Nothing asks SkyDemonConnect:
 * the app's Sender never starts, each state sets what a poll would
 * have, see states.js, and its cockpit set-up has no FIS of openAIP's.
 */
"use strict";

(function () {
  /** Appends child to el: an element, text, or a list of them. */
  function append(el, child) {
    if (child === null || child === undefined) {
      return;
    }
    if (Array.isArray(child)) {
      for (const c of child) {
        append(el, c);
      }
    } else if (child instanceof Node) {
      el.appendChild(child);
    } else {
      el.appendChild(document.createTextNode(String(child)));
    }
  }

  const FSComponent = {
    createRef: () => ({ instance: null }),
    /** An element of tag, with its ref, class and children. */
    buildComponent(tag, props, ...children) {
      if (typeof tag !== "string") {
        throw new Error("only elements are built here, not components");
      }
      const el = document.createElement(tag);
      for (const [name, value] of Object.entries(props || {})) {
        if (name === "ref") {
          value.instance = el;
        } else if (name === "class") {
          el.className = value;
        } else {
          el.setAttribute(name, value);
        }
      }
      append(el, children);
      return el;
    },
  };

  /** A Subject that tells its subscribers of a new value, as the SDK's. */
  const Subject = {
    create(value) {
      const handlers = new Set();
      return {
        get: () => value,
        set(v) {
          if (v === value) {
            return;
          }
          value = v;
          for (const h of Array.from(handlers)) {
            h(value);
          }
        },
        sub(h, now) {
          handlers.add(h);
          if (now) {
            h(value);
          }
          return { destroy: () => handlers.delete(h) };
        },
      };
    },
  };

  class DisplayComponent {
    constructor(props) {
      this.props = props;
    }
    onAfterRender() {}
    destroy() {}
  }

  // The SimVars of the state shown, by name, 0 for any other, and the key
  // events and SimVars its aircraft doesn't take: see show.
  let values = {};
  let ignored = [];

  // The cockpit set-up's key events, each with the SimVar it sets, as the
  // sim reads it back, of the value sent and the others, as jstest's
  // load.js has them: frequencies sent in Hz are read back in MHz, the
  // ADF's, sent as BCD32 with four digits after the point, in kHz, but for
  // what is no frequency of an ADF.
  const KEYS = {
    "K:AP_ALT_VAR_SET_ENGLISH": ["AUTOPILOT ALTITUDE LOCK VAR:1", (v) => v],
    "K:HEADING_BUG_SET": ["AUTOPILOT HEADING LOCK DIR:1", (v) => v],
    "K:VOR1_SET": ["NAV OBS:1", (v) => v],
    "K:VOR2_SET": ["NAV OBS:2", (v) => v],
    "K:COM_RADIO_SET_HZ": ["COM ACTIVE FREQUENCY:1", (v) => v / 1e6],
    "K:COM_STBY_RADIO_SET_HZ": ["COM STANDBY FREQUENCY:1", (v) => v / 1e6],
    "K:COM2_RADIO_SET_HZ": ["COM ACTIVE FREQUENCY:2", (v) => v / 1e6],
    "K:COM2_STBY_RADIO_SET_HZ": ["COM STANDBY FREQUENCY:2", (v) => v / 1e6],
    "K:COM1_RECEIVE_SELECT": ["COM RECEIVE EX1:1", (v) => v],
    "K:COM2_RECEIVE_SELECT": ["COM RECEIVE EX1:2", (v) => v],
    "K:NAV1_RADIO_SET_HZ": ["NAV ACTIVE FREQUENCY:1", (v) => v / 1e6],
    "K:NAV1_STBY_SET_HZ": ["NAV STANDBY FREQUENCY:1", (v) => v / 1e6],
    "K:NAV2_RADIO_SET_HZ": ["NAV ACTIVE FREQUENCY:2", (v) => v / 1e6],
    "K:NAV2_STBY_SET_HZ": ["NAV STANDBY FREQUENCY:2", (v) => v / 1e6],
    "K:ADF_STBY_SET": [
      "ADF STANDBY FREQUENCY:1",
      (v) => {
        const khz = Number(v.toString(16)) / 10000;
        return khz >= 100 && khz < 1800
          ? khz
          : values["ADF STANDBY FREQUENCY:1"];
      },
    ],
    // Sent as BCD16, read back as a number.
    "K:1:XPNDR_SET": ["TRANSPONDER CODE:1", (v) => Number(v.toString(16))],
    // To the sim's sea-level pressure, as the B key.
    "K:BAROMETRIC": [
      "KOHLSMAN SETTING MB:1",
      () => values["SEA LEVEL PRESSURE"],
    ],
    // In sixteenths of a hPa.
    "K:KOHLSMAN_SET": ["KOHLSMAN SETTING MB:1", (v) => v / 16],
  };

  window.SimVar = {
    GetSimVarValue: (name) => (name in values ? values[name] : 0),
    SetSimVarValue: (name, unit, v) => {
      const key = KEYS[name];
      if (ignored.includes(name)) {
        return Promise.resolve();
      }
      if (key) {
        values[key[0]] = key[1](v, values);
      } else {
        values[name] = v;
      }
      return Promise.resolve();
    },
  };
  window.msfssdk = {
    DisplayComponent,
    FSComponent,
    Subject,
    FacilityLoader: class {},
    FacilityRepository: { getRepository: () => ({}) },
    // 3° east, so that the tracks are magnetic, as in the sim.
    MagVar: { get: () => 3 },
  };
  window.EFB_API = { use: () => {} };

  // The EFB's notifications, which the app also logs.
  const notifications = { addNotification: () => {} };

  /**
   * Shows state, of states.js, as the EFB does: the page made of the
   * app's view, the state's SimVars, what its aircraft ignores and its
   * set-up, then opened, so that it measures the window. get
   * gives the names of the app's scope, see render.js. The set-up may
   * wait for the app's timers, which render.js runs. shown is the app's
   * Sender and view then.
   */
  window.show = async function (state, get) {
    values = Object.assign({}, state.simVars);
    ignored = state.ignored || [];
    const Sender = get("Sender");
    const View = get("SkyDemonConnectView");
    const sender = new Sender({}, notifications);
    sender.setup.fisAt = () => Promise.resolve(null);
    const view = new View({ sender });
    const root = view.render();
    document.body.appendChild(root);
    view.onAfterRender(root);
    await state.setup({ sender, view, values, get });
    view.onOpen();
    window.shown = { sender, view };
  };
})();
