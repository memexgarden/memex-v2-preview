import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import type {
  TutorialBackgroundRemoteInterface,
  TutorialBackgroundState,
  TutorialBackgroundEvent,
} from "./types";

export interface Deps extends BackgroundModuleDeps {}

export class TutorialBackgroundLogic extends LogicWithRPC<
  Deps,
  TutorialBackgroundState,
  TutorialBackgroundEvent,
  TutorialBackgroundRemoteInterface
> {
  remoteInterface: TutorialBackgroundRemoteInterface =
    this.createRemoteInterface({
      events: this.events,
      setupTutorialSession: this.setupTutorialSession,
    });

  constructor(deps: Deps) {
    super({ deps, initialState: {} });
  }

  setupTutorialSession(): Promise<{ uid: string }> {
    const { auth } = this.deps.services;
    const call = <A>(work: () => Promise<A>) =>
      Effect.tryPromise({ try: work, catch: (error) => error });
    return runBoundaryEffect(
      Effect.gen(function* () {
        const currentUser = yield* call(() => auth.getCurrentUser());
        if (currentUser && !currentUser.isAnonymous) {
          return { uid: currentUser.uid };
        }

        yield* call(() => auth.setPersistence("session"));
        const user = yield* call(() => auth.signInAnonymously());
        return { uid: user.uid };
      }),
    );
  }
}
