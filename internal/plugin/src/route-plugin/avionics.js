  /**
   * Asks with the message dialog of the G3000's GTC or the G3X Touch, which
   * open opens in the view stack shown, as a view entry whose ref takes a
   * request, see GtcMessageDialog and UiMessageDialog: a function of the
   * question's text, which returns whether LOAD was chosen, false for KEEP
   * and for a question closed or replaced. stack names the view stack
   * shown, e.g. the GTC's of its control mode: a question while one of
   * ours is still open there asks in its dialog, as the avionics throw on
   * a popup opened twice in a stack, and a request ends the one before,
   * as replaced. One still open in another stack, e.g. of the GTC's MFD
   * mode after the pilot changed to its PFD mode, keeps the question
   * before, which no longer loads anything: see askIn. Its close closes
   * those still open, as their flight is left, by close, of an entry,
   * which returns whether it closed it: the avionics close theirs only
   * at a power-on, not with the flight. It returns how many it closed.
   * Where the avionics' own question holds the dialog in the stack, e.g.
   * the GTC's of a VNAV constraint, open throws that it is already open:
   * it then throws an error marked busy, which asks once that dialog is
   * closed, see askOrDefer.
   * @param {() => any} open
   * @param {() => unknown} [stack]
   * @param {(entry: any) => boolean} [close]
   */
  function dialogAsker(open, stack = () => "", close = () => false) {
    // Our dialogs open, by their stack: { entry, seq }, seq that of the
    // question last asked in it.
    const shown = new Map();
    let asked = 0;
    /** @param {string} text */
    const ask = (text) => {
      const seq = ++asked;
      const key = String(stack());
      let held = shown.get(key);
      if (!held) {
        let entry;
        try {
          entry = open();
        } catch (e) {
          if (!errorText(e).includes("already open")) {
            throw e;
          }
          throw Object.assign(
            new Error("the dialog asks a question of its own"),
            { busy: true },
          );
        }
        held = { entry, seq };
        shown.set(key, held);
      }
      held.seq = seq;
      const done = () => {
        if (shown.get(key) === held && held.seq === seq) {
          shown.delete(key);
        }
      };
      let answer;
      try {
        answer = held.entry.ref.request({
          message: text,
          showRejectButton: true,
          acceptButtonLabel: "LOAD",
          rejectButtonLabel: "KEEP",
        });
      } catch (e) {
        done();
        throw e;
      }
      return Promise.resolve(answer).then(
        (result) => {
          done();
          return !!result && !result.wasCancelled && result.payload === true;
        },
        (e) => {
          done();
          throw e;
        },
      );
    };
    // Closing one ends its question as closed, KEEP, see done: it is
    // dropped here too, so that the next opens one anew.
    return Object.assign(ask, {
      close: () => {
        let n = 0;
        for (const [key, held] of [...shown]) {
          if (close(held.entry)) {
            shown.delete(key);
            n++;
          }
        }
        return n;
      },
    });
  }

  /**
   * The view stack a G3000 GTC shows, gtc's GtcService, which opens its
   * popups there: one for each of its control modes, the MFD's for each
   * display pane. The GTC keys them by the pane it wants to control,
   * its private desiredDisplayPane, see getCurrentMainViewStackKey, which
   * selectedDisplayPane is too, but while no pane is selected, -1.
   * @param {G3000GtcPluginBinder["gtcService"]} gtc
   */
  function gtcStack(gtc) {
    const get = (sub) =>
      sub && typeof sub.get === "function" ? sub.get() : "";
    const mode = get(gtc.activeControlMode);
    if (mode !== "MFD") {
      return mode;
    }
    const selected = get(gtc.selectedDisplayPane);
    const pane =
      selected === "" || selected === -1
        ? // Private to the GTC: by its name, which the typings allow.
          get(gtc["desiredDisplayPane"])
        : selected;
    return mode + pane;
  }

  /**
   * The avionics a plugin runs in, told by its binder, which each fills
   * with parts of its own, null for a binder of none of them, e.g. one an
   * update changed: rather than load with another's FMS and loader, the
   * plugin then leaves the routes to the EFB app. Its parts:
   * - name, as the pilot's messages call it;
   * - client, the query parameter client of its requests, by which
   *   SkyDemonConnect tells the EFB app which avionics load the routes,
   *   "" for the G1000's, which send none;
   * - here, whether this instrument loads the routes: the avionics load
   *   the plugin into each of theirs of its target, but one loads them,
   *   and why, should none of them, else "";
   * - loads, whether it can: the framework has its route loader;
   * - fms(binder), the FMS of the flight plan the routes go to;
   * - scope and loader(fms), the user waypoints' scope, see userIcao, and
   *   the route loader of the EFB's routes: see loadV2;
   * - altitudes, whether the levels go to the avionics' VNAV, see
   *   setLevels;
   * - ask(text), the question in a dialog, see dialogAsker; the G1000's,
   *   null, asks its own way, see ask;
   * - elsewhere, whether the avionics load routes of their own, e.g. the
   *   EFB's, in another instrument, whose changes to the flight plan the
   *   loads wait for too: see idle;
   * - totalizer, their fuel totalizer: set(bus, gallons) sets its fuel
   *   remaining by their event bus, see g1000Totalizer, garminTotalizer
   *   and g3000Totalizer, to gallons(), the fuel on board as their own
   *   figure has it, see fuelTotal and usableFuel, which what names, and
   *   returns what it set, e.g. "fuel totalizer"; here, whether this
   *   instrument follows the fuel on board for it, see FuelWatch, also
   *   where it loads no routes, e.g. a G3X Touch with an external
   *   navigator; none, whether it starts at none; power, the topic of
   *   their power, each power-on of which sets it back to none, "" for
   *   none.
   * @returns {Avionics | null}
   */
  function avionicsOf(binder) {
    const b = binder || {};
    const hasGarminLoader = !!(
      garmin && garmin.GarminPrimaryFlightPlanRouteLoader
    );
    if (b.gtcService) {
      // Typed as the G3000's binder, so that typecheck-js checks what is
      // read of it against the G3000's typings.
      /** @type {G3000GtcPluginBinder} */
      const g3000 = b;
      const gtc = g3000.gtcService;
      // The GTC that controls the MFD, whose flight plan it is, on the
      // left: of two horizontal ones, as in the TBM 930, the pilot's; of
      // four vertical ones, the left of the MFD's two. Its MFD loads the
      // EFB's routes, which the GTC's flight planner and facility
      // repository are synced with.
      const left = !!gtc.hasMfdMode && gtc.displayPaneControlIndex === 1;
      return {
        name: "G3000",
        client: "g3000",
        here: left,
        why: "",
        loads: hasGarminLoader,
        fms: (bb) => /** @type {G3000GtcPluginBinder} */ (bb).fms,
        scope: "G3K",
        loader: garminLoader,
        altitudes: true,
        // The GTC closes a popup only as the active view of the stack
        // shown, by going back: one elsewhere stays.
        ask: dialogAsker(
          () => gtc.openPopup(DIALOG_KEY),
          () => gtcStack(gtc),
          (entry) => {
            const active = gtc.activeView;
            if (
              !active ||
              typeof active.get !== "function" ||
              active.get() !== entry ||
              typeof gtc.goBack !== "function"
            ) {
              return false;
            }
            gtc.goBack();
            return true;
          },
        ),
        elsewhere: true,
        // Its fuel on board for its weights too, where the framework has
        // its setting, see g3000Totalizer.
        totalizer: {
          set: g3000Totalizer,
          gallons: usableFuel,
          what: "the usable fuel on board",
          here: left,
          none: true,
          power: "avionics_global_power",
        },
      };
    }
    if (b.uiService && b.fms && b.fms.internalFms) {
      // Typed as the G3X Touch's binder, as the G3000's above.
      /** @type {G3XTouchPluginBinder} */
      const touch = b;
      const ui = touch.uiService;
      // The count of external navigators, 0 without: one the config
      // doesn't tell, as of another version, counts as one.
      const fmsConfig = touch.config && touch.config.fms;
      const count = fmsConfig ? fmsConfig.externalFplSourceCount : undefined;
      const known = typeof count === "number";
      const external = !known || count > 0;
      return {
        name: "G3X Touch",
        client: "g3x",
        // The first display, the primary one, which loads the EFB's
        // routes into its internal flight plan. That one has no VNAV: its
        // FMS, unlike an external navigator's, has no vertical path
        // calculator, and nothing in the G3X Touch sets its altitudes.
        // Not one with an external navigator, e.g. a GNS 430 or a GTN,
        // whose flight plan it may fly: the EFB app sends that one the
        // routes, while the route plugin asking would stop it.
        here: !!touch.fms.internalFms.isPrimary && !external,
        why: !known
          ? "its config doesn't tell whether its flight plans may come " +
            "from another navigator; the EFB app sends the routes"
          : external
            ? "its flight plans may come from another navigator, which the " +
              "EFB app sends the routes"
            : "",
        loads: !!(g3x && g3x.G3XInternalPrimaryFlightPlanRouteLoader),
        fms: (bb) => /** @type {G3XTouchPluginBinder} */ (bb).fms.internalFms,
        scope: "G3X",
        loader: () =>
          new g3x.G3XInternalPrimaryFlightPlanRouteLoader(touch.fms),
        altitudes: false,
        ask: dialogAsker(
          () => ui.openMfdPopup(OVERLAY_LAYER, DIALOG_KEY),
          undefined,
          (entry) =>
            typeof ui.closeMfdPopup === "function" &&
            ui.closeMfdPopup((popup) => popup.ref === entry.ref),
        ),
        elsewhere: false,
        // Of the first display, also with an external navigator, whose
        // cockpit the EFB app sets up.
        totalizer: {
          set: garminTotalizer,
          gallons: usableFuel,
          what: "the usable fuel on board",
          here: !!touch.fms.internalFms.isPrimary,
          none: true,
          power: "",
        },
      };
    }
    // The G1000's MFD binds its view service, which its dialog opens in,
    // see ask, both versions, and neither the GTC's nor the G3X Touch's
    // UI service.
    const views = b.viewService;
    if (views && typeof views.open === "function" && !b.uiService) {
      return g1000Avionics();
    }
    return null;
  }

  /**
   * The G1000's part: see avionicsOf.
   * @returns {Avionics}
   */
  function g1000Avionics() {
    return {
      name: "G1000",
      client: "",
      here: true,
      why: "",
      loads: true,
      fms: (bb) => bb.fms,
      scope: "NXI",
      loader: garminLoader,
      altitudes: true,
      ask: null,
      elsewhere: false,
      // As its fuel computer starts at FUEL TOTAL QUANTITY.
      totalizer: {
        set: g1000Totalizer,
        gallons: fuelTotal,
        what: "the fuel on board",
        here: true,
        none: false,
        power: "",
      },
    };
  }

  /**
   * Sets the G1000's fuel totalizer, its MFD's fuel computer, which GAL
   * REM and GAL USED show, to gallons remaining, as its FUEL REM softkeys
   * do, which counts the fuel used from 0 again: it starts at the fuel
   * the aircraft holds as the MFD starts, and takes each drop of it
   * since for fuel used, a load's too, but no rise. Synced, as from
   * another instrument, and not cached, so that an instrument started
   * later doesn't take it again.
   * @param {EventBus} bus
   * @param {number} gallons
   * @returns {string} what it set
   */
  function g1000Totalizer(bus, gallons) {
    bus.pub(
      "fuel_adjustment",
      { direction: "set", amount: gallons },
      true,
      false,
    );
    return "fuel totalizer";
  }

  /**
   * Sets the fuel totalizer of the G3000, in its MFD, or of the G3X
   * Touch, to gallons remaining, by the command their own pages send it,
   * which counts the fuel used from 0 again: theirs starts at none, and
   * the G3000's again with each power-on of its avionics. Only the
   * totalizer: see g3000Totalizer for the G3000's fuel on board. Synced
   * and not cached, as g1000Totalizer.
   * @param {EventBus} bus
   * @param {number} gallons
   * @returns {string} what it set
   */
  function garminTotalizer(bus, gallons) {
    bus.pub("fuel_totalizer_set_remaining", gallons, true, false);
    return "fuel totalizer";
  }

  /**
   * Sets the G3000's fuel totalizer, see garminTotalizer, to gallons,
   * then its fuel on board for its weights, its Weight and Fuel page's
   * FOB, the user setting weightFuelInitialFob of g3000WeightFuel, where
   * the framework has it, as its Weight and Balance page's FOB SYNC sets
   * both: the usable gallons in pounds by G3000_LBS_PER_GALLON, by which
   * the MFD counts the totalizer's fuel remaining in pounds for its
   * weights. A fuel on board that fails to set is logged, the totalizer
   * set all the same, which alone it returns then. Each power-on of its
   * avionics sets both back to none.
   * @param {EventBus} bus
   * @param {number} gallons
   * @returns {string} what it set
   */
  function g3000Totalizer(bus, gallons) {
    const set = garminTotalizer(bus, gallons);
    if (!g3000WeightFuel) {
      return set;
    }
    try {
      g3000WeightFuel.getManager(bus).getSetting("weightFuelInitialFob").value =
        gallons * G3000_LBS_PER_GALLON;
      return set + " and fuel on board";
    } catch (e) {
      console.error(
        "[SkyDemonConnect] G3000 fuel on board not set, its fuel totalizer is: " +
          errorText(e),
      );
      return set;
    }
  }

  /**
   * The usable fuel the aircraft holds, in gallons, the framework's
   * fuel_usable_total, by which the G3000's FOB SYNC sets its totalizer
   * and the G3X Touch counts its fuel on board: FUEL TOTAL QUANTITY less
   * UNUSABLE FUEL TOTAL QUANTITY, but in the sim's new fuel system,
   * whose total is usable already.
   */
  function usableFuel() {
    const total = fuelTotal();
    if (SimVar.GetSimVarValue("NEW FUEL SYSTEM", "bool")) {
      return total;
    }
    const unusable =
      Number(
        SimVar.GetSimVarValue("UNUSABLE FUEL TOTAL QUANTITY", "gallons"),
      ) || 0;
    return Math.max(total - unusable, 0);
  }

  /**
   * The route loader of the G1000's and the G3000's EFB routes.
   * @param {Fms} fms
   */
  function garminLoader(fms) {
    return new garmin.GarminPrimaryFlightPlanRouteLoader(fms, {
      allowRnpArApproaches: false,
    });
  }

  /**
   * Whether a batch of changes to fms's primary flight plan is open in
   * another instrument, as its flight planner tells: an open batch shows
   * in the plan's batch stack only in the instrument that opened it, see
   * idle. Undefined events, as of an older framework, tell none. A close
   * missed, e.g. as that instrument reloaded, would hold up every load:
   * the plan deleted, a batch open for SYNCED_BATCH_MS, and clear(), for
   * a new flight, end them.
   * @param {Fms | null} fms
   * @returns {{ (): boolean, clear: () => void }}
   */
  function syncedBatches(fms) {
    // The open batches' times opened, by their UUID.
    const open = new Map();
    const planner = fms && fms.flightPlanner;
    const busy = () => {
      const now = Date.now();
      for (const [uuid, at] of open) {
        if (now - at > SYNCED_BATCH_MS) {
          open.delete(uuid);
        }
      }
      return open.size > 0;
    };
    busy.clear = () => open.clear();
    if (!planner || typeof planner.onEvent !== "function") {
      return busy;
    }
    const ours = (e) => !!e && e.planIndex === PRIMARY_PLAN;
    const track = (opened) => (e) => {
      if (!ours(e) || !e.isSynced || !e.batch) {
        return;
      }
      if (opened) {
        open.set(e.batch.uuid, Date.now());
      } else {
        open.delete(e.batch.uuid);
      }
    };
    planner.onEvent("fplBatchOpened").handle(track(true));
    planner.onEvent("fplBatchClosed").handle(track(false));
    planner.onEvent("fplDeleted").handle((e) => {
      if (ours(e)) {
        open.clear();
      }
    });
    return busy;
  }
