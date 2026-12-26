// The messages between the mobile app and the saved screen, a web page the
// app shows in a WebView after the person shares a link. The app owns the save
// and the backend calls; the page owns everything the person sees.
import type { AnnotationEntity, TagEntity } from "../page-interactions/types";
import type {
  MobileRpcRequest,
  MobileRpcResponse,
} from "../mobile-browser/types";

/** Path of the saved screen on the web deployment. */
export const MOBILE_SAVED_PAGE_PATH = "/mobile-saved-page/";

export const MOBILE_SAVED_PAGE_READY_MESSAGE_TYPE = "MEMEX_SAVED_PAGE_READY";
export const MOBILE_SAVED_PAGE_PRESENTED_MESSAGE_TYPE =
  "MEMEX_SAVED_PAGE_PRESENTED";
export const MOBILE_SAVED_PAGE_RPC_CANCEL_MESSAGE_TYPE =
  "MEMEX_SAVED_PAGE_RPC_CANCEL";
export const MOBILE_SAVED_PAGE_RPC_REQUEST_MESSAGE_TYPE =
  "MEMEX_SAVED_PAGE_RPC_REQUEST";
export const MOBILE_SAVED_PAGE_STATE_MESSAGE_TYPE = "MEMEX_SAVED_PAGE_STATE";
export const MOBILE_SAVED_PAGE_RPC_RESPONSE_MESSAGE_TYPE =
  "MEMEX_SAVED_PAGE_RPC_RESPONSE";
export const MOBILE_SAVED_PAGE_BACK_MESSAGE_TYPE = "MEMEX_SAVED_PAGE_BACK";

export interface MobileSavedPageQueueItem {
  id: string;
  url: string;
  status: "pending" | "sending" | "failed";
  error?: string;
}

export interface MobileSavedPageQueue {
  items: MobileSavedPageQueueItem[];
  error: string | null;
}

/** What the app knows about the current share, sent on every change. */
export interface MobileSavedPageNativeState {
  screenId: string | null;
  themeVariant: "light" | "dark";
  processingRequestId: string | null;
  saveError: string | null;
  saveQueue: MobileSavedPageQueue;
  readerReady: boolean;
  readerError: string | null;
  canAnnotate: boolean;
}

/** The calls the page makes into the app. */
export interface MobileSavedPageNativeActions {
  loadSavedPage(
    processingRequestId: string,
  ): Promise<{ contentId: string; tagIds: string[] }>;
  loadSavedPageTags(signal?: AbortSignal): Promise<TagEntity[]>;
  savePageNote(params: {
    contentId: string;
    note: string;
    annotationId: string;
    annotation: AnnotationEntity | null;
  }): Promise<AnnotationEntity>;
  savePageTags(params: {
    contentId: string;
    addedTagIds: string[];
    removedTagIds: string[];
  }): Promise<void>;
  reportError(message: string, context: string): Promise<void>;
  onBack(): Promise<void>;
  onAnnotate(): Promise<void>;
  onRetrySave(): Promise<void>;
  onRetryQueuedSave(id: string): Promise<void>;
  onResumeQueue(): Promise<void>;
}

export type MobileSavedPageActionName = keyof MobileSavedPageNativeActions;

const ACTION_NAMES: readonly MobileSavedPageActionName[] = [
  "loadSavedPage",
  "loadSavedPageTags",
  "savePageNote",
  "savePageTags",
  "reportError",
  "onBack",
  "onAnnotate",
  "onRetrySave",
  "onRetryQueuedSave",
  "onResumeQueue",
];

export function isMobileSavedPageActionName(
  value: string,
): value is MobileSavedPageActionName {
  return (ACTION_NAMES as readonly string[]).includes(value);
}

/** Page → app, sent with `ReactNativeWebView.postMessage`. */
export type MobileSavedPageWebMessage =
  | { type: typeof MOBILE_SAVED_PAGE_RPC_CANCEL_MESSAGE_TYPE; id: string }
  | { type: typeof MOBILE_SAVED_PAGE_READY_MESSAGE_TYPE }
  | {
      type: typeof MOBILE_SAVED_PAGE_PRESENTED_MESSAGE_TYPE;
      screenId: string;
    }
  | {
      type: typeof MOBILE_SAVED_PAGE_RPC_REQUEST_MESSAGE_TYPE;
      request: MobileRpcRequest;
    };

/** App → page, dispatched as a window event. */
export type MobileSavedPageNativeMessage =
  | {
      type: typeof MOBILE_SAVED_PAGE_STATE_MESSAGE_TYPE;
      state: MobileSavedPageNativeState;
    }
  | {
      type: typeof MOBILE_SAVED_PAGE_RPC_RESPONSE_MESSAGE_TYPE;
      response: MobileRpcResponse;
    }
  | { type: typeof MOBILE_SAVED_PAGE_BACK_MESSAGE_TYPE };

export function parseMobileSavedPageWebMessage(
  data: string,
): MobileSavedPageWebMessage | null {
  let message: unknown;
  try {
    message = JSON.parse(data);
  } catch {
    return null;
  }
  if (!message || typeof message !== "object" || !("type" in message)) {
    return null;
  }
  const candidate = message as Partial<{
    type: unknown;
    id: unknown;
    screenId: unknown;
    request: Partial<MobileRpcRequest>;
  }>;
  switch (candidate.type) {
    case MOBILE_SAVED_PAGE_READY_MESSAGE_TYPE:
      return { type: MOBILE_SAVED_PAGE_READY_MESSAGE_TYPE };
    case MOBILE_SAVED_PAGE_PRESENTED_MESSAGE_TYPE:
      return typeof candidate.screenId === "string"
        ? {
            type: MOBILE_SAVED_PAGE_PRESENTED_MESSAGE_TYPE,
            screenId: candidate.screenId,
          }
        : null;
    case MOBILE_SAVED_PAGE_RPC_CANCEL_MESSAGE_TYPE:
      return typeof candidate.id === "string" && candidate.id.length > 0
        ? { type: MOBILE_SAVED_PAGE_RPC_CANCEL_MESSAGE_TYPE, id: candidate.id }
        : null;
    case MOBILE_SAVED_PAGE_RPC_REQUEST_MESSAGE_TYPE: {
      const request = candidate.request;
      return request?.type === "RPC_REQUEST" &&
        typeof request.id === "string" &&
        typeof request.moduleName === "string" &&
        typeof request.methodName === "string" &&
        Array.isArray(request.args)
        ? {
            type: MOBILE_SAVED_PAGE_RPC_REQUEST_MESSAGE_TYPE,
            request: request as MobileRpcRequest,
          }
        : null;
    }
    default:
      return null;
  }
}
