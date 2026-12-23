// The globals the plugin's scripts read, as the MSFS SDK's packages type
// them, for make typecheck-js: tsc checks the scripts' calls into the
// avionics framework against these. The packages are those of the
// framework the sim ships, as Working Title publishes them on npm, pinned
// in tools/js/package.json: the avionics framework (msfssdk), Garmin's
// part of it (garminsdk), the G3X Touch's (g3xtouch), the G3000 GTC's,
// of its plugins' binder, the G3000's common part (wtg3000common), and
// the EFB's app registry (EFB_API, which its package declares itself).
// The G1000 NXi has no such package: what the plugin reads of its binder
// isn't checked here; only its view service's members are, as the
// plugin starts, see Avionics.hooks.
import type * as MsfsSdk from "@microsoft/msfs-sdk";
import type * as GarminSdk from "@microsoft/msfs-garminsdk";
import type * as G3XTouch from "@microsoft/msfs-wtg3x";
import type * as G3000Gtc from "@microsoft/msfs-wtg3000-gtc";
import type * as G3000Common from "@microsoft/msfs-wtg3000-common";
import type {} from "@microsoft/msfs-efb-api";

declare global {
  interface Window {
    // The framework, with what an older or newer one may have besides:
    // the sim's game states, which the scripts take from the sim's own
    // global GameState without.
    msfssdk: typeof MsfsSdk & { GameState?: Record<string, number> };
    garminsdk: typeof GarminSdk;
    g3xtouch: typeof G3XTouch;
    // The G3000's common part, which its GTC loads: see g3000WeightFuel.
    wtg3000common?: typeof G3000Common;
  }

  // What the scripts' own errors carry: see pilotError, within and
  // resolve.
  interface Error {
    forPilot?: boolean;
    timedOut?: boolean;
    tooMany?: boolean;
  }

  // The framework's types the scripts name in JSDoc.
  type ComponentProps = MsfsSdk.ComponentProps;
  type DisplayComponent<P> = MsfsSdk.DisplayComponent<P>;
  type EventBus = MsfsSdk.EventBus;
  type FacilityLoader = MsfsSdk.FacilityLoader;
  type FlightPlan = MsfsSdk.FlightPlan;
  type NearestSearchSession =
    | Awaited<ReturnType<FacilityLoader["startNearestSearchSession"]>>
    | Awaited<
        ReturnType<FacilityLoader["startNearestSearchSessionWithIcaoStructs"]>
      >;
  type FlightPlanRouteAltitude = MsfsSdk.FlightPlanRouteAltitude;
  type FlightPlanRouteLoader = GarminSdk.GarminFlightPlanRouteLoader;
  type NodeReference<T> = MsfsSdk.NodeReference<T>;
  type VNode = MsfsSdk.VNode;
  type Subject<T> = MsfsSdk.Subject<T>;
  // The FMS of the flight plan the route plugin loads routes into: the
  // G1000's and the G3000's. The G3X Touch's, a G3XFms, has the members
  // the plugin calls of it as well, which the check below makes sure of.
  type Fms = GarminSdk.Fms;
  // The binders of the G3000's GTC and the G3X Touch, see avionicsOf.
  type G3000GtcPluginBinder = G3000Gtc.G3000GtcPluginBinder;
  type G3XTouchPluginBinder = G3XTouch.G3XTouchPluginBinder;

  // What a script uses of the avionics or the EFB that an update may
  // change, as these typings are those of the SDK pinned: see hooksLine.
  interface Hook {
    name: string;
    found: boolean;
    without: string;
  }

  // The avionics a route plugin runs in, see avionicsOf.
  interface Avionics {
    name: string;
    client: string;
    here: boolean;
    why: string;
    loads: boolean;
    fms(binder: any): Fms;
    scope: string;
    loader(fms: Fms): FlightPlanRouteLoader;
    altitudes: boolean;
    ask:
      | (((text: string, what?: string) => Promise<boolean | null>) & {
          close(): number;
        })
      | null;
    elsewhere: boolean;
    totalizer: {
      set(bus: EventBus, gallons: number): string;
      gallons(): number;
      what: string;
      here: boolean;
      none: boolean;
      power: string;
    };
    power: { topic: string; starting(): boolean };
    hooks: Hook[];
  }
}

// The framework's elements take the attributes of HTML's, e.g. a class,
// which its typings have for JSX only.
declare module "@microsoft/msfs-sdk" {
  interface ComponentProps {
    class?: string;
  }
}

// The members of Fms the route plugin calls for the G3X Touch, see
// avionicsOf: all but the altitudes', which it sets for the others only,
// the Direct-To's, see keepDirectTo, whose Fms is G3XFms's internalFms,
// and bus, which G3XFms declares private, so it can't be picked here:
// keepUsers reads it only where it is there, else it does without the
// facility repository.
type G3XCalls = Pick<
  Fms,
  | "addUserFacility"
  | "removeUserFacility"
  | "facLoader"
  | "flightPlanner"
  | "getPrimaryFlightPlan"
  | "hasPrimaryFlightPlan"
  | "getDirectToFlightPlan"
  | "hasDirectToFlightPlan"
  | "activateNearestLeg"
>;
type Calls<T extends G3XCalls> = T;
export type G3XHasThem = Calls<G3XTouch.G3XFms>;
