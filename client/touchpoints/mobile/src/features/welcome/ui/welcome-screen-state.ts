import type { Effect } from "effect";
import type { RefObject } from "react";
import type { ScaledSize } from "react-native";
import { WebView } from "react-native-webview";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { AppContextType } from "~/features/global-ui-state/types";
import type { ShareIntent } from "expo-share-intent";
import type { NativeTokens } from "~/features/core/ui/tokens";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import type { LinkSaveQueueSnapshot } from "../logic/types";
import type {
  MobileContentScriptRpcCancelMessage,
  MobileContentScriptRpcEventMessage,
  MobileContentScriptRpcRequestMessage,
  MobileContentScriptRpcResponseMessage,
  MobileDocumentBoundMessage,
  MobileImageFullscreenRequestMessage,
} from "@app/common/features/mobile-browser/types";
import { type MobileWebViewDocumentStartedMessage } from "./mobile-webview-bridge";
import {
  AuthWebViewState,
  ChildWebViewState,
  MainWebViewErrorState,
  MobileOAuthOverlayState,
} from "../utils/web-view-state-types";
import { MobileSharedPayloadItem } from "../utils/mobile-share-payload";
import {
  SaveUrlRequestFailureState,
  SaveUrlSentPillState,
} from "../utils/save-url-request-values";

import type { WelcomeScreenSearchParams } from "../types";
export type { WelcomeScreenSearchParams } from "../types";

export interface WelcomeScreenLogicDependencies extends AppContextType {
  tokens: NativeTokens;
  shareIntent: ShareIntent;
  resetShareIntent: () => void;
  isReady: boolean;
  hasShareIntent: boolean;
  searchParams: WelcomeScreenSearchParams;
  currentAppUrl: string | null;
  windowDimensions: ScaledSize;
  /** Android navigation bar inset in dp; null on other platforms, which keep `env(safe-area-inset-bottom)`. */
  nativeBottomSafeAreaInset: number | null;
  webViewRef: RefObject<WebView | null>;
  childWebViewRef: RefObject<WebView | null>;
  authWebViewRef: RefObject<WebView | null>;
  sidebarWebViewRef: RefObject<WebView | null>;
  onInitialPresentationReady?: () => void;
}

export type WelcomeScreenLogicDeps = Pick<
  WelcomeScreenLogicDependencies,
  "globalLogic" | "services"
>;

export type WelcomeScreenLogicProps = Omit<
  WelcomeScreenLogicDependencies,
  "globalLogic" | "services"
>;

export type StateUpdate<T> = T | ((current: T) => T);

/** Live reads and writes of `WelcomeScreenLogic` state for the functions it calls. */
export interface WelcomeScreenStateAccess {
  getState: () => Readonly<WelcomeScreenState>;
  setState: (updates: Partial<WelcomeScreenState>) => void;
}

/**
 * What every operation that `WelcomeScreenLogic` calls may read. The Logic
 * gives accessors: inputs and the signal change while it runs.
 */
/** The task runner of the Logic, for the operations that record their progress in state. */
type WelcomeScreenTaskRunner = (
  name:
    | "openSaveUrlTopUp"
    | "openSaveUrlSupport"
    | "returnToDefaultInstance"
    | "saveSidebarVisibility",
  task: () => Promise<void> | Effect.Effect<void, unknown>,
) => Promise<void>;

export interface WelcomeScreenOperationBase extends WelcomeScreenStateAccess {
  services: WelcomeScreenLogicDeps["services"];
  globalLogic: WelcomeScreenLogicDeps["globalLogic"];
  getInputs: () => WelcomeScreenLogicProps;
  getSignal: () => AbortSignal;
  runTask: WelcomeScreenTaskRunner;
  /** Runs the cleanup when the Logic cleans up (see `Logic.registerCleanup`). */
  registerCleanup: (cleanup: () => void) => () => void;
}

type SavePageLoadingState = "saving" | "saved";

type MobileImageFullscreenState = Pick<
  MobileImageFullscreenRequestMessage,
  "url" | "altText"
>;

/**
 * The sidebar view's panel over or next to the website view. `layout` is
 * null until the sidebar view first reported one.
 */
export interface MobileSidebarPanelState {
  isOpen: boolean;
  layout: "overlay" | "side" | null;
  sideWidthPx: number | null;
}

export interface WelcomeScreenState {
  loadContentScriptState: TaskState;
  loadContentScriptError: string | null;
  loadSidebarVisibilityState: TaskState;
  loadSidebarVisibilityError: string | null;
  saveSidebarVisibilityState: TaskState;
  saveSidebarVisibilityError: string | null;
  openSaveUrlTopUpState: TaskState;
  openSaveUrlTopUpError: string | null;
  openSaveUrlSupportState: TaskState;
  openSaveUrlSupportError: string | null;
  /** Return to the default deployment from the main web view failure screen. */
  returnToDefaultInstanceState: TaskState;
  returnToDefaultInstanceError: string | null;
  linkSaveQueue: LinkSaveQueueSnapshot;
  sharedSavePage: {
    id: string;
    url: string;
    requestId?: string;
    processingRequestId?: string;
    queued?: boolean;
  } | null;
  forwardedShareItems: MobileSharedPayloadItem[];
  forwardedShareNonce: string | undefined;
  oauthOverlayState: MobileOAuthOverlayState | null;
  authWebViewState: AuthWebViewState | null;
  imageFullscreenState: MobileImageFullscreenState | null;
  currentWebViewUrl: string | null;
  mobileContentScriptSource: string | null;
  /** Identifies `mobileContentScriptSource`; computed once when it is set. */
  mobileContentScriptSourceKey: string;
  mobileContentScriptManifestRuntimeVersion: string | null;
  mainWebViewError: MainWebViewErrorState | null;
  pendingSharedSaveUrl: string | null;
  nativeShareSavePageLoadingState: SavePageLoadingState | null;
  childRuntimeErrorMessage: string | null;
  saveUrlRequestFailureState: SaveUrlRequestFailureState | null;
  saveUrlSentPillState: SaveUrlSentPillState | null;
  childWebViewState: ChildWebViewState | null;
  childDocumentReadyState: MobileWebViewDocumentStartedMessage | null;
  isWebViewLoaded: boolean;
  isMainWebViewLoading: boolean;
  hasResolvedInitialAuthState: boolean;
  mobileActionSidebarVisible: boolean;
  shouldMountChildWebView: boolean;
  sidebarPanel: MobileSidebarPanelState;
  /** Changes to mount a new sidebar view after its process stopped. */
  sidebarViewReloadKey: number;
}

/**
 * What the state reactions of `WelcomeScreenLogic` depend on: its own state,
 * the auth plugin's session and the inputs the reactions read.
 */
export interface WelcomeScreenReactionSnapshot {
  state: WelcomeScreenState;
  currentAuthSession: AuthSessionPayload | null;
  hasAuthSession: boolean | null;
  inputs: WelcomeScreenLogicProps;
}

/** The page helper messages the app relays between the two views. */
export type MobileSidebarRelayMessage = MobileDocumentBoundMessage<
  | MobileContentScriptRpcRequestMessage
  | MobileContentScriptRpcResponseMessage
  | MobileContentScriptRpcEventMessage
  | MobileContentScriptRpcCancelMessage
>;

export type PendingChildWebViewOpen = {
  url: string;
  savedUrl?: string;
  selectorId?: string;
};

export type ForwardedImageShare = {
  id: string;
  apiUrl: string;
  accountGeneration: number;
  cancelled: boolean;
};
