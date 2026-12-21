import { reservedEmail } from "./identity.mjs";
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
  async function saveTimeZone(id, data) {
    const zone = clientTimeZone(data);
    if (zone) await accountStorage.saveTimeZone({ id, zone });
  }

  async function signIn(mode, request, input) {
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
    const response = await native(path, { request, body });
    if (!response.ok) return nativeError(response);
    const result = await response.json();
    const provider = anonymous ? "anonymous" : "email";
    if (result.twoFactorRedirect)
      return challengeResponse(response, { provider });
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
      throw new Error("Better Auth did not issue its signed session token");
    if (mode === "signup") await saveTimeZone(result.user.id, input.data);
    return sessionResponse(bearer, provider);
  }

  // Better Auth's default anonymous linking can create a different user.
  // Memex's content is owned by the guest's existing UUID. Change that
  // user's credentials atomically, subject to the unique account/email keys.
  async function claimGuest(request, active, input) {
    const ctx = await auth.$context;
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
    const hash = await ctx.password.hash(password);
    const expired = new Error("Guest session expired");
    let claimed;
    try {
      claimed = await accountStorage.claimGuest({
        adapter: ctx.adapter,
        userId: active.user.id,
        sessionId: active.session.id,
        email,
        hash,
        expired,
      });
    } catch (error) {
      if (error === expired) return invalidSession();
      if (error.code === "23505")
        return authError(
          422,
          "user_already_exists",
          "This email cannot be used for this account.",
        );
      throw error;
    }
    if (!claimed)
      return authError(
        409,
        "conflict",
        "This guest account has already been claimed.",
      );
    await saveTimeZone(active.user.id, input.data);
    if (ctx.options.emailAndPassword?.requireEmailVerification) {
      await accountStorage.deleteUserSessions(
        ctx.internalAdapter,
        active.user.id,
      );
      const sent = await native("/send-verification-email", {
        request,
        body: { email, callbackURL: `${publicOrigin}/auth` },
      });
      if (!sent.ok) return nativeError(sent);
      return authError(
        403,
        "email_not_confirmed",
        "Confirm your email and sign in to your account.",
      );
    }
    return authJson(await getWireUser(active.user.id, "email"));
  }

  async function update(request, input) {
    const active = await accessSession(request);
    if (!active) return invalidSession();
    if (active.readOnlyDemo) return readOnlyDemoError();
    if (
      input.email !== undefined &&
      input.password !== undefined &&
      active.user.is_anonymous
    )
      return claimGuest(request, active, input);
    if (input.email !== undefined && input.password !== undefined) {
      return authError(
        400,
        "validation_failed",
        "Update your email and password separately.",
      );
    }
    if (input.email !== undefined) {
      const response = await native("/change-email", {
        request,
        bearer: active.bearer,
        body: { newEmail: input.email, callbackURL: `${publicOrigin}/auth` },
      });
      if (!response.ok) return nativeError(response);
    } else if (input.password !== undefined) {
      const response = await native("/change-password", {
        request,
        bearer: active.bearer,
        body: {
          newPassword: input.password,
          currentPassword: input.current_password,
        },
      });
      if (!response.ok) return nativeError(response);
    }
    await saveTimeZone(active.user.id, input.data);
    return authJson(
      await getWireUser(active.user.id, active.session.memexProvider),
    );
  }
  return { signIn, update };
}
