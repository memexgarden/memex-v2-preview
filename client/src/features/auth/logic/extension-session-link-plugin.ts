import { Effect, Exit } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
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
    this.currentRun ??= runBoundaryEffect(
      this.runWhileRequested(runReconciliation),
    );
    return this.currentRun;
  }

  /** Fails with the last run, because a later run repeats the work of a failed one. */
  private runWhileRequested(
    runReconciliation: (
      navigation: ExtensionSessionLinkNavigation | null,
    ) => Promise<void>,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      let lastRun: Exit.Exit<void, unknown> = Exit.void;
      while (this.isRunRequested) {
        this.isRunRequested = false;
        const navigation = this.pendingNavigation;
        this.pendingNavigation = null;
        lastRun = yield* Effect.exit(
          Effect.tryPromise({
            try: () => runReconciliation(navigation),
            catch: (error) => error,
          }),
        );
      }
      this.currentRun = null;
      yield* lastRun;
    });
  }
}
