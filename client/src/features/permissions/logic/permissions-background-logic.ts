import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import type {
  PermissionsBackgroundEvents,
  PermissionsBackgroundRemoteInterface,
  PermissionsBackgroundState,
} from "./types";

export interface Deps extends BackgroundModuleDeps {}

export class PermissionsBackgroundLogic extends LogicWithRPC<
  Deps,
  PermissionsBackgroundState,
  PermissionsBackgroundEvents,
  PermissionsBackgroundRemoteInterface
> {
  remoteInterface: PermissionsBackgroundRemoteInterface =
    this.createRemoteInterface({
      events: this.events,
      hasFullPageAccess: this.hasFullPageAccess,
      hasScriptingAccess: this.hasScriptingAccess,
    });

  constructor(deps: Deps) {
    super({ deps, initialState: {} });
  }

  async hasFullPageAccess(): Promise<boolean> {
    return this.deps.services.permissions.hasFullPageAccess();
  }

  async hasScriptingAccess(): Promise<boolean> {
    return this.deps.services.permissions.hasScriptingAccess();
  }
}
