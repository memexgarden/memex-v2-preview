import { Effect, Result } from "effect";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import type { AppDependencies } from "~/features/core/types";
import { getJwtSubject } from "~/features/core/utils/jwt";

export interface GlobalUIAuthState {
  nativeAuthSessionState: TaskState;
  nativeAuthSessionError: string | null;
  currentUserId: string | null;
  hasAuthSession: boolean | null;
  currentAuthSession: AuthSessionPayload | null;
  remainingUsageBalanceMicros: number | null;
  count: number;
}

export interface AuthLogicPluginDependencies {
  services: Pick<AppDependencies["services"], "errorHandling" | "revenuecat">;
  background: Pick<AppDependencies["background"], "auth">;
}

export class AuthLogicPlugin extends LogicPlugin<
  AuthLogicPluginDependencies,
  GlobalUIAuthState
> {
  private nativeSessionRevision = 0;
  private webAuthRevision = 0;
  private nativeAuthSessionRequest: {
    signal: AbortSignal;
    promise: Promise<void>;
  } | null = null;

  constructor(deps: AuthLogicPluginDependencies) {
    super({
      deps,
      initialState: {
        nativeAuthSessionState: "pristine",
        nativeAuthSessionError: null,
        currentUserId: null,
        hasAuthSession: null,
        currentAuthSession: null,
        remainingUsageBalanceMicros: null,
        count: 0,
      },
    });
  }

  loadNativeAuthSession = async () => {
    if (this.nativeSessionRevision > 0) {
      return;
    }
    const signal = this.signal;
    if (this.nativeAuthSessionRequest?.signal === signal) {
      return this.nativeAuthSessionRequest.promise;
    }
    const revision = this.nativeSessionRevision;
    const promise = this.executeTask("nativeAuthSession", () =>
      Effect.gen({ self: this }, function* () {
        const result = yield* Effect.result(
          Effect.tryPromise({
            try: () => this.deps.background.auth.getAuthSession(),
            catch: (error) => error,
          }),
        );
        if (signal.aborted || revision !== this.nativeSessionRevision) {
          return;
        }
        if (Result.isFailure(result)) {
          this.deps.services.errorHandling.captureError(result.failure, {
            context: "Failed to load native auth session",
            errorClass: "yellow",
          });
          this.applyNativeAuthSession(null);
          return yield* Effect.fail(result.failure);
        }
        this.applyNativeAuthSession(result.success);
      }),
    ).finally(() => {
      if (this.nativeAuthSessionRequest?.promise === promise) {
        this.nativeAuthSessionRequest = null;
      }
    });
    this.nativeAuthSessionRequest = { signal, promise };
    return promise;
  };

  private applyNativeAuthSession(session: AuthSessionPayload | null) {
    const currentUserId = session ? getJwtSubject(session.accessToken) : null;
    this.setState({
      currentAuthSession: session,
      hasAuthSession: session != null,
      currentUserId,
      remainingUsageBalanceMicros:
        currentUserId === this.state.currentUserId
          ? this.state.remainingUsageBalanceMicros
          : null,
    });
  }

  setNativeAuthSession = (session: AuthSessionPayload | null) => {
    this.nativeSessionRevision += 1;
    this.applyNativeAuthSession(session);

    void this.deps.background.auth.setAuthSession(session).catch((error) => {
      this.deps.services.errorHandling.captureError(error, {
        context: "Failed to persist native auth session",
        errorClass: "yellow",
      });
    });
  };

  setWebAuthState = async (params: {
    hasAuthSession: boolean;
    userId?: string | null;
    remainingUsageBalanceMicros?: number | null;
  }) => {
    const signal = this.signal;
    const revision = ++this.webAuthRevision;
    const nativeSession = this.state.currentAuthSession;
    const hasNativeAuthSession = nativeSession != null;
    const currentUserId = nativeSession
      ? getJwtSubject(nativeSession.accessToken)
      : (params.userId ?? null);
    this.setState({
      hasAuthSession: params.hasAuthSession || hasNativeAuthSession,
      currentUserId,
      remainingUsageBalanceMicros:
        params.userId === currentUserId &&
        typeof params.remainingUsageBalanceMicros === "number"
          ? params.remainingUsageBalanceMicros
          : null,
    });

    // executeTask would drop a login while the previous logout is syncing.
    const outcome = await runTask({
      name: "syncWebAuth",
      deps: this.deps,
      signal,
      task: () =>
        Effect.gen({ self: this }, function* () {
          if (!params.hasAuthSession || currentUserId != null) {
            const result = yield* Effect.result(
              Effect.tryPromise({
                try: () =>
                  this.deps.services.revenuecat.syncUser(currentUserId),
                catch: (error) => error,
              }),
            );
            if (signal.aborted || revision !== this.webAuthRevision) return;
            if (Result.isFailure(result)) {
              this.deps.services.errorHandling.captureError(result.failure, {
                context: "Failed to sync RevenueCat user",
                errorClass: "yellow",
              });
            }
          }
          if (
            !params.hasAuthSession &&
            !hasNativeAuthSession &&
            !this.state.hasAuthSession
          ) {
            this.deps.services.errorHandling.setUser(null);
          }
        }),
    });
    if (outcome.kind === "defect" || outcome.kind === "error") {
      this.deps.services.errorHandling.captureError(outcome.error, {
        context: "Failed to apply web auth state",
        errorClass: "yellow",
      });
    }
  };

  incrementCount = () => {
    this.setState({ count: this.state.count + 1 });
  };
}
