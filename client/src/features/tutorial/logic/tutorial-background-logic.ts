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

  async setupTutorialSession() {
    const currentUser = await this.deps.services.auth.getCurrentUser();
    if (currentUser && !currentUser.isAnonymous) {
      return { uid: currentUser.uid };
    }

    await this.deps.services.auth.setPersistence("session");
    const user = await this.deps.services.auth.signInAnonymously();

    return { uid: user.uid };
  }
}
