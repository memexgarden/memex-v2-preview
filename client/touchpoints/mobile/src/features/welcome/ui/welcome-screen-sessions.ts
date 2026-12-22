import { type MobileDashboardReturnState } from "./mobile-navigation-stack";
import { ChildContentScriptInjectionAttempt } from "../utils/screen-helpers";
import { createMobileDocumentKey } from "./welcome-screen-helpers";
import type { WelcomeScreenOperationBase } from "./welcome-screen-state";

/**
 * The private mutable values of `WelcomeScreenLogic`, in one record for each
 * part of the screen. The Logic owns these records. The operation modules
 * read and write only the records that their dependency type names.
 */
export interface WelcomeScreenSessions {
  nativeBridge: { isInstanceSelectionInFlight: boolean };
  /** The website view: its main frame, document, errors and mounting. */
  child: {
    childErrorReportTimes: number[];
    /** Changes with every main-frame document of the website view. */
    childDocumentKey: string;
    /** Open chunk requests of the website view's current document. */
    childChunkRequests: { documentKey: string; inFlight: number };
    childWebViewHasOpenOverlay: boolean;
  };
  /** The main web view: its native URL, navigation, back state and ready state. */
  main: {
    dashboardReturnState: MobileDashboardReturnState | null;
  };
  /** The content script runtime of the website view: its source and injections. */
  runtime: {
    lastChildContentScriptInjection: string | null;
    // The last document the runtime went into, with its source and version.
    // A load start keeps it: document ids are unique, and a document that
    // already got the runtime must not get it again.
    injectedChildDocumentKey: string | null;
    failedChildContentScriptInjection: string | null;
    childContentScriptInjectionAttempt: ChildContentScriptInjectionAttempt | null;
    lastChildContentScriptRetryAt: number;
    lastChildRuntimeInjectionGateLogKey: string | null;
    lastChildContentScriptUnavailableReport: string | null;
    hasStartedContentScriptCache: boolean;
    mobileContentScriptSourceLoad: number;
    isLoadingMobileContentScriptSource: boolean;
  };
}

/** The part of the operation base that a function reads. */
export type OperationBase<K extends keyof WelcomeScreenOperationBase> = Pick<
  WelcomeScreenOperationBase,
  K
>;

/** A narrow dependency object: the base members and session records used. */
export type WelcomeScreenDeps<
  B extends keyof WelcomeScreenOperationBase,
  S extends keyof WelcomeScreenSessions = never,
> = { base: OperationBase<B> } & Pick<WelcomeScreenSessions, S>;

export const createWelcomeScreenSessions = (): WelcomeScreenSessions => ({
  nativeBridge: { isInstanceSelectionInFlight: false },
  child: {
    childErrorReportTimes: [],
    childDocumentKey: createMobileDocumentKey(),
    childChunkRequests: { documentKey: "", inFlight: 0 },
    childWebViewHasOpenOverlay: false,
  },
  main: {
    dashboardReturnState: null,
  },
  runtime: {
    lastChildContentScriptInjection: null,
    injectedChildDocumentKey: null,
    failedChildContentScriptInjection: null,
    childContentScriptInjectionAttempt: null,
    lastChildContentScriptRetryAt: 0,
    lastChildRuntimeInjectionGateLogKey: null,
    lastChildContentScriptUnavailableReport: null,
    hasStartedContentScriptCache: false,
    mobileContentScriptSourceLoad: 0,
    isLoadingMobileContentScriptSource: false,
  },
});
