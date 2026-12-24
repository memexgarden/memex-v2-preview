import { Effect } from "effect";
import { formatAuthError } from "@/features/auth/utils/auth-form-errors";
import type {
  AuthPageLogicDependencies,
  AuthPageLogicState,
  AuthSuccessPayload,
} from "./logic-types";

type SetState = (updates: Partial<AuthPageLogicState>) => void;
type AuthService = AuthPageLogicDependencies["authService"];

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
  setState,
}: {
  authService: Pick<AuthService, "sendPasswordResetEmail">;
  email: string;
  setState: SetState;
}): Effect.Effect<void, Error> {
  return submit(
    setState,
    Effect.gen(function* () {
      yield* call(() => authService.sendPasswordResetEmail(email));
      setState({ passwordResetSent: true });
    }),
  );
}

export function saveNewPassword({
  authService,
  password,
  setState,
  onSaved,
}: {
  authService: Pick<AuthService, "updatePassword">;
  password: string;
  setState: SetState;
  onSaved: () => void;
}): Effect.Effect<void, Error> {
  return submit(
    setState,
    Effect.gen(function* () {
      yield* call(() => authService.updatePassword(password));
      onSaved();
    }),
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
      onSignedIn(result ?? undefined);
    }),
  );
}
