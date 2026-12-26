import { AsyncLocalStorage } from "node:async_hooks";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import {
  anonymous,
  bearer,
  genericOAuth,
  oneTimeToken,
  twoFactor,
} from "better-auth/plugins";
import { verifyFirebasePassword } from "./firebase-password.mjs";
import { providerTimeLimit } from "./provider-requests.mjs";

const socialSignIn = (path) =>
  path === "/callback/:id" || path === "/sign-in/social";
const verifiesSecondFactor = (path) =>
  path === "/two-factor/verify-totp" ||
  path === "/two-factor/verify-backup-code";

function memexTwoFactor() {
  const plugin = twoFactor({ issuer: "Memex", allowPasswordless: true });
  // Use the same single-use, attempt-limited challenge for provider callbacks
  // and password sign-ins. The pinned plugin normally gates just passwords.
  const [challenge] = plugin.hooks.after;
  plugin.hooks.after = [
    {
      ...challenge,
      matcher: (ctx) => challenge.matcher(ctx) || socialSignIn(ctx.path),
    },
    {
      matcher: (ctx) =>
        challenge.matcher(ctx) ||
        socialSignIn(ctx.path) ||
        verifiesSecondFactor(ctx.path),
      handler: createAuthMiddleware(async (ctx) => {
        if (ctx.context.returned?.twoFactorRedirect) {
          ctx.context.responseHeaders?.delete("location");
          ctx.context.responseHeaders?.delete("set-auth-token");
          return;
        }
        // A challenge leaves newSession null. A surviving 2FA session
        // was either explicitly verified or admitted by BA's signed,
        // server-recorded trusted-device check. Never set this on input.
        const authenticated = ctx.context.newSession;
        if (authenticated?.user.twoFactorEnabled) {
          await ctx.context.internalAdapter.updateSession(
            authenticated.session.token,
            {
              memexMfaVerified: true,
            },
          );
        }
      }),
    },
  ];
  return plugin;
}

export const reservedEmail = (email) =>
  typeof email === "string" &&
  (/@[^@]*\.invalid$/i.test(email.trim()) ||
    /^(?:anonymous|agent)-[0-9a-f-]{36}@memex\.garden$/i.test(email.trim()));

// The metadata of the account that the current sign-up creates. Better Auth
// stores it with the account, so a failure leaves neither and a retry works.
export const signUpMetadata = new AsyncLocalStorage();

export async function createIdentity({
  pool,
  publicOrigin,
  secret,
  providers = [],
  socialProviders = {},
  trustedOrigins = [],
  sendResetPassword,
  sendVerificationEmail,
  requireEmailVerification = false,
}) {
  if (typeof secret !== "string" || Buffer.byteLength(secret) < 32) {
    throw new Error(
      "Better Auth needs an instance-specific secret of at least 32 bytes",
    );
  }
  if (requireEmailVerification && !sendVerificationEmail) {
    throw new Error("Email verification requires an email delivery service");
  }
  const password = {
    hash: hashPassword,
    async verify({ hash, password }) {
      if (hash.startsWith("$fbscrypt$"))
        return verifyFirebasePassword(hash, password);
      if (!/^\$2[aby]\$/.test(hash)) return verifyPassword({ hash, password });
      const {
        rows: [row],
      } = await pool.query(
        "select memex_auth.verify_legacy_password($1, $2) as matches",
        [password, hash],
      );
      return row.matches === true;
    },
  };
  return betterAuth({
    appName: "Memex",
    baseURL: publicOrigin,
    basePath: "/api/auth",
    secret,
    database: pool,
    trustedOrigins: [publicOrigin, ...trustedOrigins],
    advanced: { database: { generateId: "uuid" } },
    telemetry: { enabled: false },
    emailAndPassword: {
      enabled: true,
      password,
      requireEmailVerification,
      revokeSessionsOnPasswordReset: true,
      ...(sendResetPassword && { sendResetPassword }),
    },
    ...(sendVerificationEmail && {
      emailVerification: { sendVerificationEmail },
    }),
    session: {
      cookieCache: { enabled: false },
      additionalFields: {
        memexProvider: { type: "string", required: false, input: false },
        memexMfaVerified: {
          type: "boolean",
          required: false,
          input: false,
          defaultValue: false,
        },
      },
    },
    account: {
      encryptOAuthTokens: true,
      accountLinking: {
        enabled: true,
        disableImplicitLinking: true,
        allowDifferentEmails: true,
        trustedProviders: [
          ...providers.map((provider) => provider.providerId),
          "twitter",
        ],
      },
    },
    user: {
      changeEmail: { enabled: true },
      additionalFields: {
        user_metadata: {
          type: "json",
          required: false,
          input: false,
          returned: false,
        },
      },
    },
    socialProviders,
    plugins: [
      anonymous({ disableDeleteAnonymousUser: true }),
      ...(providers.length ? [genericOAuth({ config: providers })] : []),
      providerTimeLimit(),
      memexTwoFactor(),
      bearer({ requireSignature: true }),
      // Sign-in links (sign-in-link.mjs). Its HTTP endpoints are not
      // routed; Memex Auth calls them through auth.api only.
      oneTimeToken({
        expiresIn: 5,
        storeToken: "hashed",
        disableClientRequest: true,
        disableSetSessionCookie: true,
      }),
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const credentialEmail =
          ctx.path === "/change-email" ? ctx.body?.newEmail : ctx.body?.email;
        if (
          (ctx.path === "/sign-up/email" || ctx.path === "/change-email") &&
          reservedEmail(credentialEmail)
        ) {
          throw new APIError("BAD_REQUEST", {
            message: "Enter a deliverable email address",
          });
        }
      }),
    },
    databaseHooks: {
      user: {
        create: {
          async before() {
            const metadata = signUpMetadata.getStore();
            return metadata && { data: { user_metadata: metadata } };
          },
        },
      },
      session: {
        create: {
          async before(session, ctx) {
            if (ctx?.path === "/sign-in/email") {
              const {
                rows: [account],
              } = await pool.query(
                `select (pending.user_id is not null and not u."emailVerified") as needs_confirmation
                                 from memex_auth."user" u left join memex_auth.unconfirmed_legacy_password pending
                                   on pending.user_id = u.id where u.id = $1`,
                [session.userId],
              );
              if (account?.needs_confirmation) {
                throw new APIError("FORBIDDEN", {
                  code: "EMAIL_NOT_VERIFIED",
                  message: "Confirm your email before signing in",
                });
              }
            }
            return { data: session };
          },
        },
      },
    },
  });
}
