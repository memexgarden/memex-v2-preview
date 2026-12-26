import { Effect } from "effect";
import { withRpcSignal } from "@/features/web-extension-rpc/utils/with-rpc-signal";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { LegacyMigrationAuthSession } from "../types";
import type { CloudFunctionMap } from "@app/common/features/cloud-functions/services/types";
import type {
  LegacyMigrationPreflight,
  SelfServeMigrationStatus,
} from "@app/common/features/user-data-migration/types";
import {
  clearV1MigrationStarted,
  markV1MigrationStarted,
} from "../utils/local-storage";

type MigrationWizardStep =
  | "loading"
  | "v1-auth"
  | "v1-checking"
  | "v2-auth"
  | "v2-correction"
  | "starting"
  | "confirmation"
  | "error";

export interface MigrationWizardState {
  step: MigrationWizardStep;
  email: string;
  password: string;
  v1Preflight: LegacyMigrationPreflight | null;
  migrationStatus: SelfServeMigrationStatus | null;
  transitionState: TaskState;
  transitionError: string | null;
}

interface MigrationWizardLogicDeps extends ExtUIContextType {
  navigate: (path: string, options?: { replace?: boolean }) => void;
}

function normalizeError(error: unknown): string {
  if (error instanceof Error) {
    return error.message
      .replace(/^Firebase:\s*/i, "")
      .replace(/\s*\(auth\/[\w-]+\)\.?$/i, "");
  }
  return "Something went wrong. Please try again.";
}

function getStatusResult(
  result: CloudFunctionMap["self-serve-user-data-migration"]["output"],
): SelfServeMigrationStatus | null {
  if (result && typeof result === "object" && "status" in result) {
    return (result as { status: SelfServeMigrationStatus | null }).status;
  }
  return null;
}

type MigrationWizardIdentity = Pick<
  MigrationWizardLogicDeps,
  "services" | "globalLogic" | "bgModules" | "storage"
>;
type MigrationWizardProps = Omit<
  MigrationWizardLogicDeps,
  keyof MigrationWizardIdentity | "globalState"
>;

export class MigrationWizardLogic extends Logic<
  MigrationWizardIdentity & {
    initialInputs: MigrationWizardProps;
  },
  MigrationWizardState
> {
  private legacyAuthSession: LegacyMigrationAuthSession | null = null;

  constructor(
    deps: MigrationWizardIdentity & { initialInputs: MigrationWizardProps },
  ) {
    super({
      deps,
      initialState: {
        step: "loading",
        email: "",
        password: "",
        v1Preflight: null,
        migrationStatus: null,
        transitionState: "pristine",
        transitionError: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    await this.bootstrap();
  }

  private bootstrap(): Promise<void> {
    const signal = this.signal;
    return this.executeTask("transition", () => this.bootstrapEffect(signal));
  }

  private bootstrapEffect(signal: AbortSignal): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      yield* Effect.tryPromise({
        try: () => this.deps.bgModules.auth.waitForSync(),
        catch: () => undefined,
      }).pipe(Effect.catch(() => Effect.void));
      if (signal.aborted) return;
      const v2User = yield* Effect.tryPromise({
        try: () => this.deps.bgModules.auth.getCurrentAuthUser(),
        catch: (error) => error,
      });
      if (signal.aborted) return;
      if (v2User) {
        const existingStatus = yield* this.readStatusEffect(signal);
        if (signal.aborted) return;
        // A failed run continues from its saved position when it starts again.
        if (existingStatus && existingStatus.status !== "failed") {
          yield* this.navigateToProductEffect(signal);
          return;
        }
        if (!existingStatus) clearV1MigrationStarted();
      }

      const auth = yield* this.getLegacyAuthSessionEffect();
      if (signal.aborted) return;
      const hasV1User = yield* Effect.try({
        try: () => auth.hasUser(),
        catch: (error) => error,
      });
      if (hasV1User) {
        yield* this.handleVerifiedV1SessionEffect(signal);
        return;
      }
      this.setState({ step: "v1-auth" });
    }).pipe(
      Effect.catch((error) => {
        if (signal.aborted) return Effect.void;
        this.setState({ step: "error" });
        this.captureTransitionError(error);
        return Effect.fail(new Error(normalizeError(error)));
      }),
    );
  }

  private captureTransitionError(error: unknown): void {
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "user-data-migration:transition",
        errorClass: "yellow",
      },
    });
  }

  setEmail = (email: string): void => this.setState({ email });
  setPassword = (password: string): void => this.setState({ password });

  private getLegacyAuthSessionEffect(): Effect.Effect<
    LegacyMigrationAuthSession,
    unknown
  > {
    return Effect.gen({ self: this }, function* () {
      if (this.legacyAuthSession) {
        return this.legacyAuthSession;
      }
      const session = yield* Effect.tryPromise({
        try: () => this.deps.services.legacyMigrationAuth.openSession(),
        catch: (error) => error,
      });
      this.legacyAuthSession = session;
      return session;
    });
  }

  signInV1WithEmail = (): Promise<void> => {
    if (!this.state.email.trim() || !this.state.password) {
      this.setState({
        transitionError: "Enter the email and password for your V1 account.",
      });
      return Promise.resolve();
    }
    const signal = this.signal;
    const email = this.state.email.trim();
    const password = this.state.password;
    return this.executeTask("transition", () =>
      this.signInV1WithEmailEffect({ email, password, signal }),
    );
  };

  private signInV1WithEmailEffect({
    email,
    password,
    signal,
  }: {
    email: string;
    password: string;
    signal: AbortSignal;
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      this.setState({ step: "v1-checking" });
      const auth = yield* this.getLegacyAuthSessionEffect();
      yield* Effect.tryPromise({
        try: () => auth.signInWithEmail({ email, password }),
        catch: (error) => error,
      });
      if (signal.aborted) return;
      yield* this.handleVerifiedV1SessionEffect(signal);
    }).pipe(
      Effect.catch((error) => {
        if (signal.aborted) return Effect.void;
        this.setState({ step: "v1-auth" });
        this.captureTransitionError(error);
        return Effect.fail(new Error(normalizeError(error)));
      }),
    );
  }

  signInV1WithGoogle = (): Promise<void> => {
    const signal = this.signal;
    return this.executeTask("transition", () =>
      this.signInV1WithGoogleEffect(signal),
    );
  };

  private signInV1WithGoogleEffect(
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      this.setState({ step: "v1-checking" });
      const auth = yield* this.getLegacyAuthSessionEffect();
      yield* Effect.tryPromise({
        try: () => auth.signInWithGoogle(),
        catch: (error) => error,
      });
      if (signal.aborted) return;
      yield* this.handleVerifiedV1SessionEffect(signal);
    }).pipe(
      Effect.catch((error) => {
        if (signal.aborted) return Effect.void;
        this.setState({ step: "v1-auth" });
        this.captureTransitionError(error);
        return Effect.fail(new Error(normalizeError(error)));
      }),
    );
  }

  private getFirebaseIdTokenEffect(): Effect.Effect<string, unknown> {
    return Effect.gen({ self: this }, function* () {
      const auth = yield* this.getLegacyAuthSessionEffect();
      return yield* Effect.tryPromise({
        try: () => auth.getIdToken(),
        catch: (error) => error,
      });
    });
  }

  private handleVerifiedV1SessionEffect(
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      this.setState({ step: "v1-checking", transitionError: null });
      const firebaseIdToken = yield* this.getFirebaseIdTokenEffect();
      if (signal.aborted) return;
      const result = yield* Effect.tryPromise({
        try: () =>
          this.deps.bgModules.auth.preflightSelfServeMigration({
            firebaseIdToken,
          }),
        catch: (error) => error,
      });
      if (signal.aborted) return;
      if (!result || !("preflight" in result)) {
        return yield* Effect.fail(
          new Error("V1 account verification returned an invalid result."),
        );
      }

      this.setState({ v1Preflight: result.preflight });
      const v2User = yield* Effect.tryPromise({
        try: () => this.deps.bgModules.auth.getCurrentAuthUser(),
        catch: (error) => error,
      });
      if (signal.aborted) return;
      if (!v2User) {
        this.setState({ step: "v2-auth" });
        return;
      }
      yield* this.startMigrationEffect(signal);
    });
  }

  handleV2AuthSuccess = (): Promise<void> => {
    const signal = this.signal;
    return this.executeTask("transition", () =>
      this.handleV2AuthSuccessEffect(signal),
    );
  };

  private handleV2AuthSuccessEffect(
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    // Rule W: the sign-in submits the migration, so the start and the report
    // of its failure finish after the wizard closes.
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        this.setState({ step: "starting" });
        yield* Effect.tryPromise({
          try: () => this.deps.bgModules.auth.hydrateCurrentUserProfile(),
          catch: (error) => error,
        });
        yield* this.startMigrationEffect(signal);
      }).pipe(
        Effect.catch((error) => {
          if (!signal.aborted) {
            this.setState({ step: "error" });
          }
          this.captureTransitionError(error);
          return Effect.fail(new Error(normalizeError(error)));
        }),
      ),
    );
  }

  private startMigrationEffect(
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      this.setState({ step: "starting", transitionError: null });
      // Rule W: the start of the migration is a write for the user, so it finishes after the wizard closes.
      const result = yield* Effect.uninterruptible(
        Effect.gen({ self: this }, function* () {
          const firebaseIdToken = yield* this.getFirebaseIdTokenEffect();
          const started = yield* Effect.tryPromise({
            try: () =>
              this.deps.bgModules.auth.startSelfServeMigration({
                firebaseIdToken,
              }),
            catch: (error) => error,
          });
          if (!started || !("status" in started)) {
            return yield* Effect.fail(
              new Error("Migration start returned an invalid result."),
            );
          }
          if (
            started.conflict !== "legacy_already_linked" &&
            started.conflict !== "destination_already_linked"
          ) {
            if (!started.status) {
              return yield* Effect.fail(
                new Error("Migration start did not return a migration run."),
              );
            }
            markV1MigrationStarted(started.status);
          }
          return started;
        }),
      );
      if (signal.aborted) return;
      if (result.conflict === "legacy_already_linked") {
        this.setState({ step: "v2-correction", migrationStatus: null });
        return;
      }
      if (result.conflict === "destination_already_linked") {
        yield* this.navigateToProductEffect(signal);
        return;
      }
      this.setState({ step: "confirmation", migrationStatus: result.status });
    });
  }

  signOutWrongV2Account = (): Promise<void> =>
    this.executeTask("transition", () => this.signOutWrongV2AccountEffect());

  private signOutWrongV2AccountEffect(): Effect.Effect<void, unknown> {
    // Rule W: sign-out and clearing website auth finish after the wizard closes.
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        this.setState({ step: "starting" });
        yield* Effect.tryPromise({
          try: () => this.deps.bgModules.auth.signOut(),
          catch: (error) => error,
        });
        yield* Effect.try({
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: this is the last step of the sign-out, so it runs after the wizard closes.
          try: () => this.deps.globalLogic.clearWebsiteAuthentication(),
          catch: (error) => error,
        });
        if (!this.signal.aborted) {
          this.setState({ step: "v2-auth" });
        }
      }).pipe(
        Effect.catch((error) => {
          if (!this.signal.aborted) {
            this.setState({ step: "v2-correction" });
          }
          this.captureTransitionError(error);
          return Effect.fail(new Error(normalizeError(error)));
        }),
      ),
    );
  }

  private readStatusEffect(
    signal: AbortSignal,
  ): Effect.Effect<SelfServeMigrationStatus | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      const result = yield* Effect.tryPromise({
        try: (readSignal) =>
          withRpcSignal(
            this.deps.bgModules.auth,
            readSignal,
          ).getSelfServeMigrationStatus(),
        catch: (error) => error,
      });
      if (signal.aborted) return null;
      const status = getStatusResult(result);
      if (status) {
        markV1MigrationStarted(status);
      } else {
        clearV1MigrationStarted();
      }
      return status;
    });
  }

  continueToProduct = async (): Promise<void> => {
    const signal = this.signal;
    let failure: { error: unknown } | undefined;
    await this.executeTask("transition", () =>
      this.navigateToProductEffect(signal).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            this.captureTransitionError(error);
            failure = { error };
          }),
        ),
      ),
    );
    if (failure) throw failure.error;
  };

  private navigateToProductEffect(
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const user = yield* Effect.tryPromise({
        try: () =>
          this.deps.bgModules.auth.getCurrentUser(false, {
            refreshIfStale: true,
          }),
        catch: (error) => error,
      });
      if (signal.aborted) return;
      const nextPath =
        user?.onboardingPath?.status === "in_progress"
          ? "/get-started"
          : "/dashboard";
      yield* Effect.try({
        try: () => this.currentInputs.navigate(nextPath, { replace: true }),
        catch: (error) => error,
      });
    });
  }

  retry = (): void => {
    if (this.state.transitionState === "running") return;
    this.setState({ step: "loading", transitionError: null });
    void this.bootstrap();
  };
}
