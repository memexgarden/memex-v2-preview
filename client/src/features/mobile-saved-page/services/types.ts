import type {
  MobileSavedPageNativeActions,
  MobileSavedPageNativeState,
} from "@app/common/features/mobile-saved-page/utils/bridge-protocol";

export interface MobileSavedPageNativeBridgeServiceInterface extends MobileSavedPageNativeActions {
  loadSavedPage(
    processingRequestId: string,
    signal?: AbortSignal,
  ): ReturnType<MobileSavedPageNativeActions["loadSavedPage"]>;
  /** Calls the listener with each state the app sends. */
  subscribeToState(
    listener: (state: MobileSavedPageNativeState) => void,
  ): () => void;
  /** Calls the listener when the person presses the hardware back button. */
  subscribeToBack(listener: () => void): () => void;
  /** Asks the app for its current state. */
  notifyReady(): void;
  /** Tells the app that the screen for this share has painted. */
  notifyPresented(screenId: string): void;
}
