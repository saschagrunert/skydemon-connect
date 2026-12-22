  const ROUTE_URL =
    "http://127.0.0.1:49080/route?plugin=" + queryValue(PLUGIN_ID);
  // The first request comes this long after the flight has started. The EFB
  // app waits longer for it, to tell that a G1000 loads the routes.
  const AFTER_START_MS = 8000;
  // How often the route plugin looks at the aircraft for its block times,
  // see watchBlocks: as often as the EFB app's pilot log does, its
  // TICK_MS, which a test checks.
  const BLOCKS_MS = 1000;
  // The G1000 loads the EFB's route by itself, which would replace ours: v2
  // does 2 s after the flight has started and the sim's route manager is
  // there, whichever comes last, and holds the flight plan from then until
  // it is done. Ours waits this long after both, and no longer than
  // MANAGER_MS for the manager, without which v2 loads none.
  const OWN_LOAD_MS = 5000;
  const MANAGER_MS = 30000;
  // A route loaded while the flight plan is being changed is refused: a
  // load waits this long at most for it, looking every IDLE_POLL_MS.
  const IDLE_MS = 30000;
  const IDLE_POLL_MS = 250;
  // A load the G1000 doesn't finish in this fails, as the MFD says: the
  // route loader's steps and v1's have no limit of their own. The route
  // loader is cancelled then, where it can be: see cancelLoad.
  const LOAD_MS = 60000;
  // The next load waits for the G1000 to be done with the one before,
  // which may go on after LOAD_MS, this long at most: should it never be,
  // the loads don't stop for good.
  const LOADER_MS = 180000;
  // The topic of the avionics' event bus that tells whether their
  // autopilot's altitude select is initialised, see altSelectInitialized.
  const ALT_SELECT_INITIALIZED = "alt_select_is_initialized";
  // What the MFD says once SkyDemonConnect answers again after it was
  // down, see DOWN_POLLS.
  const BACK_TEXT = "SkyDemonConnect is back: SkyDemon routes load again";
  // How long the flight's start is waited for at most: should the game
  // state not say by then, e.g. in an older sim, the routes are asked for
  // anyway, and the flight starts anew when it does say: see watchFlights.
  const START_MS = 120000;
  // How long the MFD shows a text, and holds it at least before the next
  // text, see message.
  const MESSAGE_MS = 12000;
  const MESSAGE_HOLD_MS = 6000;
  const MAX_WAITING_MESSAGES = 3;
  // What the MFD said of the route goes to SkyDemonConnect, see
  // SkyDemonConnectRoutePlugin.tells, in at most this many characters:
  // routeserver's MaxRouteText takes them, as contract_internal_test.go
  // checks.
  const ROUTE_TEXT_MAX = 200;
  // The key of the G1000's message dialog in its view service, both
  // versions'. Should it have no onClose (both have one), it is taken as
  // closed after DIALOG_MS.
  const G1000_DIALOG = "MessageDialog";
  const DIALOG_MS = 120000;
  // A route asked about is named by its airports, if their lookups answer
  // within this, as they may wait behind a load's for a minute or more,
  // and the polls wait for it: SkyDemonConnect takes the G1000 as gone
  // routeserver.G1000Fresh after its last request, and the EFB app would
  // offer to send the route.
  const NAME_MS = 5000;
  // The destination is reached at circuit altitude: this much above its
  // elevation, rounded up to ROUND_FT.
  const CIRCUIT_FT = 1000;
  const ROUND_FT = 100;
  // The G1000 marks an altitude invalid that needs a descent steeper than
  // 6 degrees from the one before. Less here, as its distances differ a
  // little from the route's.
  const MAX_DESCENT_DEG = 5;
  // The framework's values, should an older one not export its enums.
  const PHASE =
    sdk.VerticalFlightPhase ||
    /** @type {typeof sdk.VerticalFlightPhase} */ ({
      Climb: "Climb",
      Descent: "Descent",
    });
  const AT = sdk.AltitudeRestrictionType ? sdk.AltitudeRestrictionType.At : 1;
  /** @type {Partial<typeof sdk.LegType>} */
  const LEG = sdk.LegType || {};
  // LegDefinitionFlags.DirectTo: the legs of a Direct-To to a leg of the
  // flight plan.
  const DIRECT_TO = sdk.LegDefinitionFlags
    ? sdk.LegDefinitionFlags.DirectTo
    : 1;
  // The G3X Touch's own part of the framework, with its route loader.
  const g3x = window.g3xtouch;
  // The G3000's Weight and Fuel user settings, of its common part, which
  // its GTC and MFD load before their plugins: their manager, by the
  // event bus, syncs them to the other instruments, the MFD's too. null
  // without, e.g. in another avionics.
  const g3000WeightFuel =
    (window.wtg3000common && window.wtg3000common.WeightFuelUserSettings) ||
    null;
  // The G3000's pounds per gallon of fuel, UnitType.GALLON_FUEL's, by
  // which it converts the fuel on board and its totalizer's fuel.
  const G3000_LBS_PER_GALLON = 6.7;
  // The key of the message dialog of the G3000's GTC, GtcViewKeys's, and of
  // the G3X Touch, UiViewKeys's, and the G3X Touch's layer of popups,
  // UiViewStackLayer.Overlay.
  const DIALOG_KEY = "MessageDialog1";
  // The topic of the power of the G3000 and the G3X Touch on their event
  // bus, off once all their units are: { previous, current }, undefined
  // while none told its state yet.
  const AVIONICS_POWER = "avionics_global_power";
  // How often in a row their dialog may fail to open with an error that
  // doesn't say it is already open, each taken as a question of their
  // own, asked again with the next answer, before that error fails the
  // question: see dialogAsker.
  const DIALOG_TRIES = 5;
  // A question that fails to show is asked again at once, then this often,
  // see notOffered.
  const ASK_RETRY_MS = 60000;
  const OVERLAY_LAYER = (
    (g3x && g3x.UiViewStackLayer) ||
    /** @type {typeof g3x.UiViewStackLayer} */ ({
      Main: "Main",
      Overlay: "Overlay",
    })
  ).Overlay;
  // The flight plan the routes go to, Fms.PRIMARY_PLAN_INDEX.
  const PRIMARY_PLAN = 0;
  // A batch of changes another instrument opened is taken as closed after
  // this, should its close be missed: as long as one of the plugin's own
  // loads may take, LOAD_MS.
  const SYNCED_BATCH_MS = 60000;
