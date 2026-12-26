import type { Effect } from "effect";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import type {
  MobileWebSocketData,
  MobileWebSocketEvent,
} from "@app/common/features/mobile-browser/services/types";
import type {
  SaveContentInput,
  SaveContentOutput,
} from "@app/common/features/page-interactions/handlers/types";
import type { WelcomeScreenSearchParams } from "../types";

export type NativeVibrationPattern = number | number[];

export type NativeOAuthProvider = "apple" | "google" | "twitter";

export interface NativeLinkingServiceInterface {
  getInitialUrl(): Promise<string | null>;
  subscribeToUrls(listener: (url: string) => void): () => void;
  openUrl(url: string): Promise<void>;
}

export interface NativeInteractionServiceInterface {
  subscribeToHardwareBackPress(listener: () => boolean): () => void;
  vibrate(pattern: NativeVibrationPattern): void;
}

export interface NativeAuthBrowserResult {
  status: "success" | "cancelled" | "failed";
  url?: string;
}

export interface NativeAuthBrowserServiceInterface {
  openAuthSession(
    authorizeUrl: string,
    callbackUrl: string,
  ): Promise<NativeAuthBrowserResult>;
}

export interface NativeShareRequest {
  title?: string;
  text?: string;
  url?: string;
}

export interface NativeShareResult {
  status: "shared" | "dismissed";
  activityType?: string;
}

export interface NativeShareServiceInterface {
  share(request: NativeShareRequest): Promise<NativeShareResult>;
}

export interface NativeFetchRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

export interface NativeFetchResult {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string | null;
}

export interface NativeFetchServiceInterface {
  request(request: NativeFetchRequest): Promise<NativeFetchResult>;
}

export interface NativeOAuthServiceInterface {
  signInWithGoogle(): Promise<AuthSessionPayload>;
  requestAuthorizeUrl(params: {
    provider: NativeOAuthProvider;
    callbackUrl: string;
    scopes?: string;
    linkAccessToken?: string;
  }): Promise<string>;
  completeFromCallbackUrl(callbackUrl: string): Promise<AuthSessionPayload>;
  /** Fails with AuthSessionRejected when the server ended the session. */
  refreshAuthSession(
    session: AuthSessionPayload,
  ): Effect.Effect<AuthSessionPayload, unknown>;
}

export type MobilePlatform = "ios" | "android";

export type MobileWebAppPathname =
  | "/dashboard"
  | "/onboarding"
  | "/auth"
  | "/mobile-content-script-bridge"
  | "/sidebar-runtime/manifest.json"
  | "/mobile-saved-page/"
  | "/mobile-sidebar/";

export interface NativeRuntimeServiceInterface {
  readonly platform: MobilePlatform;
  readonly osVersion?: string;
  readonly isDevelopment: boolean;
  readonly appVersion: string;
  readonly androidPackageName: string | undefined;
  readonly iosBundleIdentifier: string | undefined;
  readonly shareExtensionKey: string;
  readonly webBackendConfigScript?: string;
  getMobileWebAppHostCandidates(): (string | undefined)[];
  getMobileWebAppUrl(pathname: MobileWebAppPathname): string;
  getMobileOAuthCallbackUrl(): string;
  getExpoHostedOAuthCallbackUrl(): string | null;
  getNativeMobilePublicOrigin(platform?: MobilePlatform): string;
  getNativeMobileApiUrl(platform?: MobilePlatform): string;
  getNativeMobileFunctionsUrl(platform?: MobilePlatform): string;
  getNativeMobilePublishableKey(): string;
  getNativeMobileGoogleWebClientId(): string;
  getNativeMobileGoogleIosClientId(): string;
  shouldUseProductionBackend(): boolean;
  isExpoGoApp(): boolean;
}

export interface NativeWindowDimensions {
  width: number;
  height: number;
  scale: number;
  fontScale: number;
}

export interface NativeHostEnvironmentServiceInterface {
  isNativeDesktopHost(): boolean;
  isNativeTabletHost(): boolean;
  getWindowDimensions(): NativeWindowDimensions;
  subscribeToWindowDimensions(
    listener: (dimensions: NativeWindowDimensions) => void,
  ): () => void;
}

export interface NativeSharedFileServiceInterface {
  readAsDataUrl(
    path: string,
    options?: { timeoutMs?: number },
  ): Promise<string>;
}

export interface NativeAppLinkServiceInterface {
  /** Synchronous launch search params when the OS exposes them immediately (iOS, Android). */
  getInitialSearchParamsSync?(): WelcomeScreenSearchParams | null;
  /** Search params of the link that launched the app. */
  getInitialSearchParams(): Promise<WelcomeScreenSearchParams>;
  /** Search params of each link the OS opens while the app runs. */
  subscribeToSearchParams(
    listener: (searchParams: WelcomeScreenSearchParams) => void,
  ): () => void;
}

export interface NativeWebSocketConnection {
  send(data: MobileWebSocketData): void;
  close(code?: number, reason?: string): void;
}

export interface NativeWebSocketServiceInterface {
  open(
    url: string,
    onEvent: (event: MobileWebSocketEvent) => void,
  ): NativeWebSocketConnection;
}

export interface WelcomeCloudSaveParams {
  url: string;
  functionsUrl: string;
  publishableKey: string;
  authSession: AuthSessionPayload;
  timeoutMs?: number;
}

export interface WelcomeCloudImageResult {
  kind: "image";
  value: string;
  fileName?: string;
  mimeType: string;
}

export interface WelcomeCloudServiceInterface {
  savePageAnnotation(
    params: Omit<WelcomeCloudSaveParams, "url">,
    body: SaveContentInput,
  ): Promise<SaveContentOutput>;
  saveContentEntity(params: WelcomeCloudSaveParams): Promise<{
    ok: true;
    processingRequestId: string;
  }>;
  saveSharedImageUrl(
    params: WelcomeCloudSaveParams,
  ): Promise<WelcomeCloudImageResult | null>;
}
