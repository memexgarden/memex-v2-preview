import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { Effect, Fiber, Result } from "effect";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import type { AppDependencies } from "~/features/core/types";
import { getJwtSubject } from "~/features/core/utils/jwt";

export interface GlobalUIAuthState {
  syncWebAuthState: TaskState;
  syncWebAuthError: string | null;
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
        syncWebAuthState: "pristine",
        syncWebAuthError: null,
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

  private reportWriteFailure(context: string) {
    const { errorHandling } = this.deps.services;
    return (error: unknown) =>
      Effect.sync(() =>
        errorHandling.captureError(error, { context, errorClass: "yellow" }),
      );
  }

  setNativeAuthSession = (session: AuthSessionPayload | null) => {
    this.nativeSessionRevision += 1;
    this.applyNativeAuthSession(session);

    void runBoundaryEffect(
      Effect.tryPromise({
        try: () => this.deps.background.auth.setAuthSession(session),
        catch: (error) => error,
      }).pipe(
        Effect.catch(
          this.reportWriteFailure("Failed to persist native auth session"),
        ),
      ),
    );
  };

  setWebAuthState = (params: {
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
      // Each revision owns the task fields. Earlier SDK writes keep running.
      syncWebAuthState: "pristine",
      syncWebAuthError: null,
      hasAuthSession: params.hasAuthSession || hasNativeAuthSession,
      currentUserId,
      remainingUsageBalanceMicros:
        params.userId === currentUserId &&
        typeof params.remainingUsageBalanceMicros === "number"
          ? params.remainingUsageBalanceMicros
          : null,
    });

    return this.executeTask("syncWebAuth", () =>
      Effect.gen({ self: this }, function* () {
        if (params.hasAuthSession && currentUserId == null) return;
        // The task can stop waiting, but billing must finish and report failures.
        const sync = yield* Effect.tryPromise({
          try: () => this.deps.services.revenuecat.syncUser(currentUserId),
          catch: (error) => error,
        }).pipe(
          Effect.tapError(
            this.reportWriteFailure("Failed to sync RevenueCat user"),
          ),
          Effect.forkDetach({ startImmediately: true, uninterruptible: true }),
        );
        const result = yield* Effect.result(Fiber.join(sync));
        if (signal.aborted || revision !== this.webAuthRevision) return;
        if (
          !params.hasAuthSession &&
          !hasNativeAuthSession &&
          !this.state.hasAuthSession
        ) {
          this.deps.services.errorHandling.setUser(null);
        }
        if (Result.isFailure(result)) return yield* Effect.fail(result.failure);
      }),
    );
  };

  incrementCount = () => {
    this.setState({ count: this.state.count + 1 });
  };
}
