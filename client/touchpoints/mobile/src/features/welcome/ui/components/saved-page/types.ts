import type { SavedPageContext } from "../../../logic/types";

/** The calls of the saved page that the screen which presents it answers. */
export interface SavedPageHostRemoteInterface {
  onPresented(): Promise<void>;
  onBack(): Promise<void>;
  onAnnotate(): Promise<void>;
  onRetrySave(): Promise<void>;
  onSignIn(): Promise<void>;
  onRetryQueuedSave(id: string): Promise<void>;
  onResumeQueue(): Promise<void>;
  getContext(): Promise<SavedPageContext>;
}
