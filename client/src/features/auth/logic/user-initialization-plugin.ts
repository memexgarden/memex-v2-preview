import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import {
  initializeUser,
  type InitializeUserOptions,
  type InitializeUserServices,
} from "../utils/initialize-user";
import type { InitializeUserFunctionOutput } from "./types";

type Deps = { services: InitializeUserServices };

/** The user initializations that run now, one for each user. */
export class UserInitializationPlugin extends LogicPlugin<
  Deps,
  Record<string, never>
> {
  private readonly pendingByUserId = new Map<
    string,
    Promise<InitializeUserFunctionOutput>
  >();

  constructor(deps: Deps) {
    super({ deps, initialState: {} });
  }

  getPending(
    userId: string,
  ): Promise<InitializeUserFunctionOutput> | undefined {
    return this.pendingByUserId.get(userId);
  }

  /** Joins a running initialization, unless only a new one opens the invite. */
  async initializeOnce(
    params: InitializeUserOptions & { userId: string },
  ): Promise<InitializeUserFunctionOutput> {
    const inFlightInitialization = this.pendingByUserId.get(params.userId);
    if (inFlightInitialization) {
      const result = await inFlightInitialization;
      if (!params.sharedInviteKey || result.sharedInvite) {
        return result;
      }
    }
    const initialization = initializeUser(this.deps.services, params);
    this.pendingByUserId.set(params.userId, initialization);
    try {
      return await initialization;
    } finally {
      if (this.pendingByUserId.get(params.userId) === initialization) {
        this.pendingByUserId.delete(params.userId);
      }
    }
  }
}
