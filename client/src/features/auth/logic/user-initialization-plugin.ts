import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import {
  initializeUser,
  type InitializeUserOptions,
  type InitializeUserServices,
} from "../utils/initialize-user";
import type { InitializeUserFunctionOutput } from "./types";

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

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
  initializeOnce(
    params: InitializeUserOptions & { userId: string },
  ): Promise<InitializeUserFunctionOutput> {
    return runBoundaryEffect(this.joinOrInitialize(params));
  }

  private joinOrInitialize(
    params: InitializeUserOptions & { userId: string },
  ): Effect.Effect<InitializeUserFunctionOutput, unknown> {
    const { pendingByUserId } = this;
    return Effect.gen({ self: this }, function* () {
      const running = pendingByUserId.get(params.userId);
      if (running) {
        const result = yield* call(() => running);
        if (!params.sharedInviteKey || result.sharedInvite) return result;
      }
      const initialization = runBoundaryEffect(
        initializeUser(this.deps.services, params),
      );
      pendingByUserId.set(params.userId, initialization);
      return yield* call(() => initialization).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (pendingByUserId.get(params.userId) === initialization) {
              pendingByUserId.delete(params.userId);
            }
          }),
        ),
      );
    });
  }
}
