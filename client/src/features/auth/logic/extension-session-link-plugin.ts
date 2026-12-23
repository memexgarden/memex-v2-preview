import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import type { ExtensionSessionLinkNavigation } from "../utils/extension-session-link-navigation";

type NoDeps = Record<string, never>;

/** The reconciliation of this browser's sign-in link that runs now. */
export class ExtensionSessionLinkPlugin extends LogicPlugin<
  NoDeps,
  Record<string, never>
> {
  /** One onboarding tab handoff at a time, for both directions of the link. */
  isOnboardingHandoffInProgress = false;
  private currentRun: Promise<void> | null = null;
  private isRunRequested = false;
  private pendingNavigation: ExtensionSessionLinkNavigation | null = null;

  constructor() {
    super({ deps: {}, initialState: {} });
  }

  /** Runs one reconciliation at a time, and once more for requests made meanwhile. */
  reconcile(
    navigation: ExtensionSessionLinkNavigation | null,
    runReconciliation: (
      navigation: ExtensionSessionLinkNavigation | null,
    ) => Promise<void>,
  ): Promise<void> {
    this.isRunRequested = true;
    this.pendingNavigation = navigation ?? this.pendingNavigation;
    if (!this.currentRun) {
      this.currentRun = (async () => {
        let failure: { error: unknown } | null = null;
        try {
          while (this.isRunRequested) {
            this.isRunRequested = false;
            const nextNavigation = this.pendingNavigation;
            this.pendingNavigation = null;
            try {
              await runReconciliation(nextNavigation);
              failure = null;
            } catch (error) {
              failure = { error };
            }
          }
        } finally {
          this.currentRun = null;
        }
        if (failure) {
          throw failure.error;
        }
      })();
    }
    return this.currentRun;
  }
}
