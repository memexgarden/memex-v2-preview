import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import type {
  AnnotationEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import type { NativeHostInstance } from "@app/common/features/ui-environment/types";
import type { QueuedLinkSave } from "../storage/types";

export interface WelcomeBackgroundRemoteInterface {
  saveSidebarPage(params: {
    url: string;
    authSession: AuthSessionPayload;
  }): Promise<void>;
  getMobileActionSidebarVisibility(): Promise<boolean | null>;
  setMobileActionSidebarVisibility(isVisible: boolean): Promise<void>;
  buildWebViewPreloadStorageStatements(params: {
    sharedPayload?: unknown;
    colorThemePreference: "light" | "dark" | "system";
  }): string;
  buildWebViewSharePayloadStorageScript(params: {
    sharedPayload: unknown;
  }): string;
}

export interface SavedPageContext {
  userId: string;
  apiUrl: string;
  functionsUrl: string;
  publishableKey: string;
  authSession: AuthSessionPayload;
}

export interface SavedPageBackgroundRemoteInterface {
  loadSavedPage(
    context: SavedPageContext,
    processingRequestId: string,
  ): Promise<{
    contentId: string;
    tagIds: string[];
  }>;
  loadSavedPageTags(context: SavedPageContext): Promise<TagEntity[]>;
  savePageTags(
    context: SavedPageContext,
    params: {
      contentId: string;
      addedTagIds: string[];
      removedTagIds: string[];
    },
  ): Promise<void>;
  savePageNote(
    context: SavedPageContext,
    params: {
      contentId: string;
      note: string;
      annotationId: string;
      annotation: AnnotationEntity | null;
    },
  ): Promise<AnnotationEntity>;
}

export interface LinkSaveQueueSnapshot {
  items: QueuedLinkSave[];
  error: string | null;
}

export type LinkSaveQueueEvent =
  | { type: "changed" }
  | { type: "sent"; id: string; processingRequestId: string };

export interface LinkSaveQueueAuth {
  getSession(): AuthSessionPayload | null;
  acceptRefresh(
    previous: AuthSessionPayload,
    refreshed: AuthSessionPayload,
  ): boolean;
  /** Drops a session that the server refused and asks for a sign-in. */
  rejectSession(session: AuthSessionPayload): void;
}

export interface LinkSaveQueueRemoteInterface {
  enqueue(params: { id: string; url: string }): Promise<void>;
  retry(id: string): Promise<void>;
  resume(): void;
  /** Sends every unsent link of the account that just signed in. */
  resumeAfterSignIn(): void;
  configureAuth(auth: LinkSaveQueueAuth | null): void;
  getSnapshot(): LinkSaveQueueSnapshot;
  subscribe(listener: (event: LinkSaveQueueEvent) => void): () => void;
}

export interface MobileInstanceBackgroundDependencies extends NativeHostInstance {
  /** Stores the origin (null: the default deployment) and reloads the app; rejects when the instance cannot be reached. */
  selectInstance: (origin: string | null) => Promise<void>;
}

export interface MobileInstanceBackgroundRemoteInterface {
  getInstance(): NativeHostInstance;
  /** A normalised origin, or null for the default deployment. Resolves only if the reload does not happen. */
  selectInstance(origin: string | null): Promise<void>;
}
