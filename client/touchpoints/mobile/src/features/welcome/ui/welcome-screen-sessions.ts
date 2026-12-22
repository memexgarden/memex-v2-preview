import { type MobileBrowserNavigationStateMessage } from "@app/common/features/mobile-browser/mobile-browser-bridge";
import {
  PendingExternalOAuthState,
  MobileBrowserWebViewSurface,
  ChildContentScriptInjectionAttempt,
} from "../utils/web-view-state-types";
import {
  SaveUrlRequestState,
  FeaturebaseJwtRequestState,
} from "../utils/save-url-request-values";
import type {
  ForwardedImageShare,
  MobileSidebarRelayMessage,
  PendingChildWebViewOpen,
  WelcomeScreenOperationBase,
  WelcomeScreenReactionSnapshot,
} from "./welcome-screen-state";
import { type MobileSidebarCommandMessage } from "@app/common/features/mobile-browser/page-bridge-protocol";
import { LatestRequest } from "@app/common/features/cancellation/latest-request";
import { type MobileDashboardReturnState } from "./mobile-navigation-stack";
import { createMobileDocumentKey } from "./welcome-screen-helpers";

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
    /** The website view's main-frame URL and title, from native events only. */
    childMainFrameUrl: string | null;
    childMainFrameTitle: string | null;
    childWebViewMountFrame: number | null;
    pendingChildWebViewOpen: PendingChildWebViewOpen | null;
    /** The document whose page helper posted its bridge ready. */
    childPageHelperReadyDocumentKey: string | null;
  };
  /** The main web view: its native URL, navigation, back state and ready state. */
  main: {
    dashboardReturnState: MobileDashboardReturnState | null;
    /** The main web view's top-level URL, from native events only. */
    mainWebViewNativeUrl: string | null;
    dashboardCanConsumeBack: boolean;
    /** Whether the page in each webview has an overlay that back should close. */
    mainWebViewHasOpenOverlay: boolean;
    isMainWebViewBridgeReady: boolean;
    mainWebViewReadyFallbackTimeout: ReturnType<typeof setTimeout> | null;
    pendingDashboardRefreshAfterLinkSave: boolean;
    latestMainNavigationState: MobileBrowserNavigationStateMessage | null;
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
  /** Save requests of links and native shares, and their timers. */
  save: {
    nativeShareSaveReturnTimeout: ReturnType<typeof setTimeout> | null;
    saveUrlRequests: Record<string, SaveUrlRequestState>;
    saveUrlRequestTimeouts: Record<string, ReturnType<typeof setTimeout>>;
    saveUrlSentPillTimeout: ReturnType<typeof setTimeout> | null;
    nativeShareSaveStartedAt: number;
    nativeShareSaveCompletedForCurrentChild: boolean;
    featurebaseJwtRequests: Record<string, FeaturebaseJwtRequestState>;
  };
  /** The sidebar view: its page, readiness and held messages. */
  sidebar: {
    sidebarVisibilityRequest: LatestRequest;
    /** The sidebar view's top-level URL, from native events only. */
    sidebarViewNavigationUrl: string | null;
    isSidebarViewReady: boolean;
    sidebarViewHasOpenOverlay: boolean;
    pendingSidebarMessages: (
      MobileSidebarRelayMessage | MobileSidebarCommandMessage
    )[];
    pendingSidebarMessagesLength: number;
    lastSentSidebarPageContext: string | null;
  };
  /** Share intents, forwarded share items and image shares. */
  share: {
    hasResolvedInitialShareIntent: boolean;
    lastInjectedShareNonce: string | null;
    shareAccountGeneration: number;
    forwardedImageShare: ForwardedImageShare | null;
    cancelledImageShareIds: Set<string>;
    lastHandledShareSignature: string | null;
    inFlightFileShare: {
      signature: string;
      signal: AbortSignal;
    } | null;
    nativeShareIntentHandledForWebViewUrl: string | null | undefined;
    shareIntentRequest: LatestRequest;
    lastHandledRouteParamUrl: string | null;
    shareAccountId: string | null;
  };
  /** The state reactions: the last snapshot and the scheduled run. */
  reactions: {
    reactionSnapshot: WelcomeScreenReactionSnapshot | null;
    isStateReactionScheduled: boolean;
    didNotifyInitialPresentationReady: boolean;
  };
  /** The sign-in view and the auth prompt. */
  auth: {
    /** The auth web view's top-level page, as its navigation reports it. */
    authWebViewNavigationUrl: string | null;
    pendingAuthRequired: {
      reason?: string;
      openerSurface: MobileBrowserWebViewSurface;
    } | null;
    lastAuthSessionAcceptedAt: number;
    lastCompletedAuthWebViewSessionKey: string | null;
  };
  /** Native OAuth sign-ins and their callbacks. */
  oauth: {
    nativeSignInInFlight: boolean;
    pendingNativeOAuthResume: string | null;
    pendingExternalOAuth: PendingExternalOAuthState | null;
    lastHandledOAuthCallbackUrl: string | null;
    pendingOAuthFallbackCallback: Promise<string | null> | null;
    resumedNativeOAuthUrl: string | null;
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

export const createWelcomeScreenSessions = (
  signal: AbortSignal,
): WelcomeScreenSessions => ({
  nativeBridge: { isInstanceSelectionInFlight: false },
  child: {
    childErrorReportTimes: [],
    childDocumentKey: createMobileDocumentKey(),
    childChunkRequests: { documentKey: "", inFlight: 0 },
    childWebViewHasOpenOverlay: false,
    childMainFrameUrl: null,
    childMainFrameTitle: null,
    childWebViewMountFrame: null,
    pendingChildWebViewOpen: null,
    childPageHelperReadyDocumentKey: null,
  },
  main: {
    dashboardReturnState: null,
    mainWebViewNativeUrl: null,
    dashboardCanConsumeBack: false,
    mainWebViewHasOpenOverlay: false,
    isMainWebViewBridgeReady: false,
    mainWebViewReadyFallbackTimeout: null,
    pendingDashboardRefreshAfterLinkSave: false,
    latestMainNavigationState: null,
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
  save: {
    nativeShareSaveReturnTimeout: null,
    saveUrlRequests: {},
    saveUrlRequestTimeouts: {},
    saveUrlSentPillTimeout: null,
    nativeShareSaveStartedAt: 0,
    nativeShareSaveCompletedForCurrentChild: false,
    featurebaseJwtRequests: {},
  },
  sidebar: {
    sidebarVisibilityRequest: new LatestRequest(signal),
    sidebarViewNavigationUrl: null,
    isSidebarViewReady: false,
    sidebarViewHasOpenOverlay: false,
    pendingSidebarMessages: [],
    pendingSidebarMessagesLength: 0,
    lastSentSidebarPageContext: null,
  },
  share: {
    hasResolvedInitialShareIntent: false,
    lastInjectedShareNonce: null,
    shareAccountGeneration: 0,
    forwardedImageShare: null,
    cancelledImageShareIds: new Set<string>(),
    lastHandledShareSignature: null,
    inFlightFileShare: null,
    nativeShareIntentHandledForWebViewUrl: undefined,
    shareIntentRequest: new LatestRequest(signal),
    lastHandledRouteParamUrl: null,
    shareAccountId: null,
  },
  reactions: {
    reactionSnapshot: null,
    isStateReactionScheduled: false,
    didNotifyInitialPresentationReady: false,
  },
  auth: {
    authWebViewNavigationUrl: null,
    pendingAuthRequired: null,
    lastAuthSessionAcceptedAt: 0,
    lastCompletedAuthWebViewSessionKey: null,
  },
  oauth: {
    nativeSignInInFlight: false,
    pendingNativeOAuthResume: null,
    pendingExternalOAuth: null,
    lastHandledOAuthCallbackUrl: null,
    pendingOAuthFallbackCallback: null,
    resumedNativeOAuthUrl: null,
  },
});
