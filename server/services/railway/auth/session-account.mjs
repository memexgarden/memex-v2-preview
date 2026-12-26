import { Effect } from "effect";
import { reservedEmail } from "./identity.mjs";
import { attempt } from "./operation.mjs";
import {
  authError,
  authJson,
  clientTimeZone,
  invalidSession,
  nativeError,
  readOnlyDemoError,
} from "./session-wire.mjs";

export function createAccounts({
  auth,
  accountStorage,
  native,
  accessSession,
  getWireUser,
  sessionResponse,
  challengeResponse,
  publicOrigin,
}) {
  const saveTimeZone = Effect.fnUntraced(function* (id, data) {
    const zone = clientTimeZone(data);
    if (zone) yield* accountStorage.saveTimeZone({ id, zone });
  });

  const signIn = Effect.fnUntraced(function* (mode, request, input) {
    const anonymous =
      mode === "signup" &&
      input.email === undefined &&
      input.password === undefined &&
      input.phone === undefined;
    let path = "/sign-in/email";
    let body = { email: input.email, password: input.password };
    if (anonymous) {
      path = "/sign-in/anonymous";
      body = {};
    } else if (mode === "signup") {
      path = "/sign-up/email";
      body.name =
        typeof input.email === "string" ? input.email.split("@")[0] : "";
      body.callbackURL = `${publicOrigin}/auth`;
    }
    const zone = mode === "signup" ? clientTimeZone(input.data) : null;
    const response = yield* native(path, {
      request,
      body,
      userMetadata: zone ? { memex_client_time_zone: zone } : undefined,
    });
    if (!response.ok) return yield* nativeError(response);
    const result = yield* attempt(() => response.json());
    const provider = anonymous ? "anonymous" : "email";
    if (result.twoFactorRedirect)
      return yield* challengeResponse(response, { provider });
    const bearer = response.headers.get("set-auth-token");
    if (!bearer && mode === "signup" && result.user) {
      // Better Auth deliberately returns indistinguishable records for
      // sign-up attempts when verification is required.
      return authJson({
        id: result.user.id,
        email: result.user.email,
        aud: "authenticated",
        role: "authenticated",
        app_metadata: { provider: "email", providers: ["email"] },
        user_metadata: {},
        created_at: result.user.createdAt,
        updated_at: result.user.updatedAt,
        identities: [],
        is_anonymous: false,
      });
    }
    if (!bearer)
      return yield* Effect.fail(
        new Error("Better Auth did not issue its signed session token"),
      );
    return yield* sessionResponse(bearer, provider);
  });

  // Better Auth's default anonymous linking can create a different user.
  // Memex's content is owned by the guest's existing UUID. Change that
  // user's credentials atomically, subject to the unique account/email keys.
  const claimGuest = Effect.fnUntraced(function* (request, active, input) {
    const ctx = yield* attempt(() => auth.$context);
    const email =
      typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
    const password = input.password;
    const fields = { email, password, name: email.split("@")[0] };
    if (
      !auth.api.signUpEmail.options.body.safeParse(fields).success ||
      reservedEmail(email)
    ) {
      return authError(
        422,
        "validation_failed",
        "Enter a valid email address and password.",
      );
    }
    if (
      password.length < ctx.password.config.minPasswordLength ||
      password.length > ctx.password.config.maxPasswordLength
    ) {
      return authError(
        422,
        "weak_password",
        "The password does not meet the configured length requirements.",
      );
    }
    const hash = yield* attempt(() => ctx.password.hash(password));
    // Before the claim: a claimed account refuses the request that repeats
    // it, so a failure after the claim could never store the time zone.
    yield* saveTimeZone(active.user.id, input.data);
    const expired = new Error("Guest session expired");
    const claimed = yield* accountStorage
      .claimGuest({
        adapter: ctx.adapter,
        userId: active.user.id,
        sessionId: active.session.id,
        email,
        hash,
        expired,
      })
      .pipe(
        Effect.catch((error) => {
          if (error === expired) return Effect.succeed(invalidSession());
          if (error.code === "23505")
            return Effect.succeed(
              authError(
                422,
                "user_already_exists",
                "This email cannot be used for this account.",
              ),
            );
          return Effect.fail(error);
        }),
      );
    if (claimed instanceof Response) return claimed;
    if (!claimed)
      return authError(
        409,
        "conflict",
        "This guest account has already been claimed.",
      );
    if (ctx.options.emailAndPassword?.requireEmailVerification) {
      yield* accountStorage.deleteUserSessions(
        ctx.internalAdapter,
        active.user.id,
      );
      const sent = yield* native("/send-verification-email", {
        request,
        body: { email, callbackURL: `${publicOrigin}/auth` },
      });
      if (!sent.ok) return yield* nativeError(sent);
      return authError(
        403,
        "email_not_confirmed",
        "Confirm your email and sign in to your account.",
      );
    }
    return authJson(yield* getWireUser(active.user.id, "email"));
  });

  const update = Effect.fnUntraced(function* (request, input) {
    const active = yield* accessSession(request);
    if (!active) return invalidSession();
    if (active.readOnlyDemo) return readOnlyDemoError();
    if (
      input.email !== undefined &&
      input.password !== undefined &&
      active.user.is_anonymous
    )
      return yield* claimGuest(request, active, input);
    if (input.email !== undefined && input.password !== undefined) {
      return authError(
        400,
        "validation_failed",
        "Update your email and password separately.",
      );
    }
    // Before the email or password: a repeat of those is refused.
    yield* saveTimeZone(active.user.id, input.data);
    if (input.email !== undefined) {
      const response = yield* native("/change-email", {
        request,
        bearer: active.bearer,
        body: { newEmail: input.email, callbackURL: `${publicOrigin}/auth` },
      });
      if (!response.ok) return yield* nativeError(response);
    } else if (input.password !== undefined) {
      const response = yield* native("/change-password", {
        request,
        bearer: active.bearer,
        body: {
          newPassword: input.password,
          currentPassword: input.current_password,
        },
      });
      if (!response.ok) return yield* nativeError(response);
    }
    return authJson(
      yield* getWireUser(active.user.id, active.session.memexProvider),
    );
  });
  return { signIn, update };
}
