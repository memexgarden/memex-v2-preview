import { Effect, type Exit } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { accessTokenUserId } from "@/features/auth/utils/access-token-claims";
import { formatAuthError } from "@/features/auth/utils/auth-form-errors";
import type {
  AuthPageLogicDependencies,
  AuthPageLogicState,
  AuthSuccessPayload,
} from "./logic-types";

type SetState = (updates: Partial<AuthPageLogicState>) => void;
type AuthService = AuthPageLogicDependencies["authService"];
type ErrorLogger = Pick<LoggerServiceInterface, "error">;

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

/**
 * Shows a failure in the form. Rule W: what the user submitted, and its
 * result, finish also when the page closes.
 */
function submit(
  setState: SetState,
  request: Effect.Effect<void, unknown>,
): Effect.Effect<void, Error> {
  return Effect.gen(function* () {
    setState({ error: null });
    yield* request;
  }).pipe(
    Effect.mapError((error) => new Error(formatAuthError(error))),
    Effect.tapError(({ message }) =>
      Effect.sync(() => setState({ error: message })),
    ),
    Effect.uninterruptible,
  );
}

export function requestPasswordReset({
  authService,
  email,
  logger,
  setState,
}: {
  authService: Pick<AuthService, "sendPasswordResetEmail">;
  email: string;
  logger: ErrorLogger;
  setState: SetState;
}): Effect.Effect<void, Error> {
  return submit(
    setState,
    Effect.gen(function* () {
      yield* call(() => authService.sendPasswordResetEmail(email));
      setState({ passwordResetSent: true });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() =>
          logger.error("Failed to send the password reset email", { error }),
        ),
      ),
    ),
  );
}

/** `getCurrentAuthUser` gives null after a failed first session read. */
export function readTokenUserId(auth: {
  refreshIdToken(): Promise<{ accessToken: string }>;
}): Effect.Effect<string | undefined, unknown> {
  return Effect.gen(function* () {
    const { accessToken } = yield* call(() => auth.refreshIdToken());
    return yield* Effect.try({
      try: () => accessTokenUserId(accessToken),
      catch: (error) => error,
    });
  });
}

/** The account that was signed in when the form opened, or why it is unknown. */
export type FormUserId = Exit.Exit<string | undefined, unknown>;

export function readFormUserId(
  authService: Pick<AuthService, "readSessionUserId">,
): Effect.Effect<FormUserId> {
  return Effect.exit(authService.readSessionUserId());
}

export function saveNewPassword({
  authService,
  userId,
  password,
  logger,
  setState,
  onSaved,
}: {
  authService: Pick<AuthService, "updatePassword">;
  userId: FormUserId;
  password: string;
  logger: ErrorLogger;
  setState: SetState;
  onSaved: () => void;
}): Effect.Effect<void, Error> {
  return submit(
    setState,
    Effect.gen(function* () {
      const formUserId = yield* userId;
      if (!formUserId)
        return yield* Effect.fail(new Error("No user logged in"));
      yield* call(() =>
        authService.updatePassword(password, { userId: formUserId }),
      );
      yield* call(async () => onSaved());
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() =>
          logger.error("Failed to save the new password", { error }),
        ),
      ),
    ),
  );
}

/** Creates the first admin account when the form asks for it, then signs in. */
export function signInWithEmail({
  inputs,
  mode,
  email,
  password,
  setState,
  onSignedIn,
}: {
  inputs: Pick<AuthPageLogicDependencies, "authService" | "instanceAdminSetup">;
  mode: "login" | "signup" | "create-admin";
  email: string;
  password: string;
  setState: SetState;
  onSignedIn: (result: AuthSuccessPayload | undefined) => void;
}): Effect.Effect<void, Error> {
  const { authService, instanceAdminSetup } = inputs;
  return submit(
    setState,
    Effect.gen(function* () {
      if (mode === "create-admin") {
        yield* call(() => instanceAdminSetup!.createAdmin(email, password));
        // The account exists now: a failed sign-in retries as a plain login.
        setState({ mode: "login", passwordConfirm: "" });
      }
      const result = yield* call(() =>
        authService.authWithEmailAndPassword(
          email,
          password,
          mode === "create-admin" ? "login" : mode,
        ),
      );
      yield* call(async () => onSignedIn(result ?? undefined));
    }),
  );
}
