import { Cause, Effect } from "effect";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { SubscriptionAuthCeremony } from "../utils/subscription-auth-coordinator";
import type { ClaudeIdentity, ClaudeIdentityServiceInterface } from "../types";
import type { EncryptedValue } from "../../core/utils/encryption";
import { getBearerToken, writeJson } from "../../core/utils/http";
import { makeRoomForUnstartedLogin } from "../utils/login-capacity";
import {
  PendingLoginBridge,
  type ClaimDependencies,
} from "./pending-login-bridge";
import { resolveLoginUiUrl } from "../utils/login-ui-url";
import { readLoginForm } from "../utils/read-login-form";
import {
  startLogin,
  type LoginCeremonyDependencies,
} from "../utils/start-login";

export const CLAUDE_IDENTITY_PROVIDER = "custom:memex-claude";
const TTL = 15 * 60_000;
const randomSecret = () => randomBytes(32).toString("base64url");
const hash = (value: string) =>
  createHash("sha256").update(value).digest("base64url");
const equal = (a: string, b: string) =>
  timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));

interface Login {
  id: string;
  browserSecret: string;
  expiresAt: number;
  state: string;
  challenge: string;
  callbackUrl: string;
  uiUrl: string;
  ceremony?: SubscriptionAuthCeremony;
  identity?: ClaudeIdentity;
  credential?: EncryptedValue;
  codeSubmitted?: boolean;
  codeHash?: string;
  accessHash?: string;
}

interface Dependencies
  extends
    ClaimDependencies<ClaudeIdentity>,
    LoginCeremonyDependencies<"claude"> {
  origin: string;
  uiUrl: string;
  allowedUiUrls: string[];
  callbackUrl: string;
  additionalCallbackUrls?: readonly string[];
  clientId: string;
  clientSecret: string;
  get: (userId: string, ceremonyId: string) => SubscriptionAuthCeremony;
  submitCode: (userId: string, ceremonyId: string, code: string) => void;
  verify: ClaudeIdentityServiceInterface["verifyLogin"];
}

/** A confidential OAuth client for Memex Auth, backed by a fresh Claude CLI login.
 * Anthropic tokens never cross the browser or the Memex Auth provider boundary.
 */
export class ClaudeLoginBridge {
  private readonly logins = new Map<string, Login>();
  private readonly pending = new PendingLoginBridge<ClaudeIdentity>();

  constructor(private readonly deps: Dependencies) {
    const origin = new URL(deps.origin);
    resolveLoginUiUrl({
      requestedUrl: null,
      defaultUrl: deps.uiUrl,
      allowedUrls: deps.allowedUiUrls,
    });
    if (
      origin.origin !== deps.origin ||
      (origin.protocol !== "https:" &&
        !["localhost", "127.0.0.1"].includes(origin.hostname)) ||
      deps.clientSecret.length < 32
    )
      throw new Error("Invalid Claude login bridge configuration");
  }

  claimForUser(userId: string): Effect.Effect<void, unknown> {
    return Effect.suspend(() => {
      this.prune();
      return this.pending.claimForUser(userId, this.deps);
    });
  }

  handle(
    request: IncomingMessage,
    response: ServerResponse,
  ): Effect.Effect<boolean> {
    return Effect.gen({ self: this }, function* () {
      const url = new URL(request.url ?? "/", this.deps.origin);
      if (!url.pathname.startsWith("/identity/claude/")) return false;
      this.prune();
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("Referrer-Policy", "no-referrer");
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.setHeader(
        "Content-Security-Policy",
        "default-src 'none'; frame-ancestors 'none'",
      );
      const activeLogin = this.logins.get(url.searchParams.get("id") ?? "");
      const uiOrigin = new URL(activeLogin?.uiUrl ?? this.deps.uiUrl).origin;
      if (request.headers.origin === uiOrigin) {
        response.setHeader("Access-Control-Allow-Origin", uiOrigin);
        response.setHeader("Vary", "Origin");
        response.setHeader(
          "Access-Control-Allow-Headers",
          "Authorization, Content-Type",
        );
        response.setHeader(
          "Access-Control-Allow-Methods",
          "GET, POST, OPTIONS",
        );
      }
      if (request.method === "OPTIONS") {
        response.writeHead(request.headers.origin === uiOrigin ? 204 : 403);
        response.end();
        return true;
      }
      yield* this.answer({ request, response, url, uiOrigin });
      return true;
    });
  }

  private answer({
    request,
    response,
    url,
    uiOrigin,
  }: {
    request: IncomingMessage;
    response: ServerResponse;
    url: URL;
    uiOrigin: string;
  }): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      if (request.method === "GET" && url.pathname.endsWith("/authorize")) {
        const p = url.searchParams;
        const callbackUrl = p.get("redirect_uri");
        if (
          p.get("client_id") !== this.deps.clientId ||
          !callbackUrl ||
          (callbackUrl !== this.deps.callbackUrl &&
            !this.deps.additionalCallbackUrls?.includes(callbackUrl)) ||
          p.get("response_type") !== "code" ||
          !p.get("state") ||
          p.get("state")!.length > 2048 ||
          p.get("code_challenge_method") !== "S256" ||
          !/^[A-Za-z0-9_-]{43}$/.test(p.get("code_challenge") ?? "")
        ) {
          return yield* Effect.fail(new Error("Invalid authorization request"));
        }
        makeRoomForUnstartedLogin(this.logins);
        const login: Login = {
          id: randomSecret(),
          browserSecret: randomSecret(),
          expiresAt: Date.now() + TTL,
          state: p.get("state")!,
          challenge: p.get("code_challenge")!,
          callbackUrl,
          uiUrl: resolveLoginUiUrl({
            requestedUrl: p.get("redirect_to"),
            defaultUrl: this.deps.uiUrl,
            allowedUrls: this.deps.allowedUiUrls,
          }),
        };
        this.logins.set(login.id, login);
        const ui = new URL(login.uiUrl);
        ui.hash = new URLSearchParams({
          claude_login: login.id,
          claude_secret: login.browserSecret,
        }).toString();
        response.writeHead(303, { Location: ui.toString() });
        response.end();
      } else if (
        url.pathname.endsWith("/login") &&
        ["GET", "POST"].includes(request.method ?? "")
      ) {
        const login = this.logins.get(url.searchParams.get("id") ?? "");
        if (
          !login ||
          !equal(getBearerToken(request), login.browserSecret) ||
          (request.headers.origin !== undefined &&
            request.headers.origin !== uiOrigin)
        ) {
          return yield* Effect.fail(
            new Error(
              "Login expired or belongs to another browser. Start again from Memex.",
            ),
          );
        }
        if (request.method === "POST") {
          const form = yield* readLoginForm(request);
          const action = form.get("action");
          if (action === "cancel") {
            if (login.ceremony?.id)
              this.deps.cancel(login.id, login.ceremony.id);
            this.pending.remove(login);
            this.logins.delete(login.id);
            writeJson(response, 200, { cancelled: true });
            return;
          }
          if (action === "start" && !login.ceremony) {
            yield* startLogin({
              deps: this.deps,
              logins: this.logins,
              login,
              provider: "claude",
              displayName: "Claude",
              verify: (credential) => this.deps.verify(credential),
            });
          } else if (action === "start" && login.ceremony) {
            // Resuming the UI must not launch another CLI process.
          } else if (
            action === "submit_code" &&
            login.ceremony?.id &&
            !login.codeSubmitted &&
            !login.identity
          ) {
            this.deps.submitCode(
              login.id,
              login.ceremony.id,
              form.get("code") ?? "",
            );
            login.codeSubmitted = true;
          } else if (
            action === "continue" &&
            login.identity &&
            !login.codeHash &&
            !login.accessHash
          ) {
            const code = randomSecret();
            login.codeHash = hash(code);
            const callback = new URL(login.callbackUrl);
            callback.searchParams.set("code", code);
            callback.searchParams.set("state", login.state);
            writeJson(response, 200, {
              redirect: callback.toString(),
            });
            return;
          } else return yield* Effect.fail(new Error("Invalid login action"));
        }
        const ceremony = login.ceremony?.id
          ? this.deps.get(login.id, login.ceremony.id)
          : login.ceremony;
        const verificationUrl = ceremony?.verificationUrl;
        if (verificationUrl) {
          const destination = new URL(verificationUrl).origin;
          if (
            ![
              "https://claude.com",
              "https://platform.claude.com",
              "https://console.anthropic.com",
            ].includes(destination)
          )
            return yield* Effect.fail(
              new Error("Unexpected Claude login destination"),
            );
        }
        writeJson(response, 200, {
          status: ceremony?.status ?? "pending",
          verificationUrl,
          codeSubmitted: login.codeSubmitted === true,
          error: ceremony?.error,
        });
      } else if (request.method === "POST" && url.pathname.endsWith("/token")) {
        const form = yield* readLoginForm(request);
        const basic = request.headers.authorization?.startsWith("Basic ")
          ? Buffer.from(request.headers.authorization.slice(6), "base64")
              .toString()
              .split(":")
          : [];
        const clientId = basic[0]
          ? decodeURIComponent(basic[0])
          : (form.get("client_id") ?? "");
        const clientSecret = basic[1]
          ? decodeURIComponent(basic[1])
          : (form.get("client_secret") ?? "");
        const login = [...this.logins.values()].find(
          (entry) => entry.codeHash === hash(form.get("code") ?? ""),
        );
        if (
          !equal(clientId, this.deps.clientId) ||
          !equal(clientSecret, this.deps.clientSecret) ||
          !login ||
          !login.identity ||
          form.get("grant_type") !== "authorization_code" ||
          form.get("redirect_uri") !== login.callbackUrl ||
          !/^[A-Za-z0-9._~-]{43,128}$/.test(form.get("code_verifier") ?? "") ||
          !equal(hash(form.get("code_verifier")!), login.challenge)
        )
          return yield* Effect.fail(new Error("Invalid token exchange"));
        login.codeHash = undefined;
        const token = randomSecret();
        login.accessHash = hash(token);
        this.pending.add(login);
        writeJson(response, 200, {
          access_token: token,
          token_type: "Bearer",
          expires_in: Math.floor((login.expiresAt - Date.now()) / 1000),
        });
      } else if (
        request.method === "GET" &&
        url.pathname.endsWith("/userinfo")
      ) {
        const login = [...this.logins.values()].find(
          (entry) => entry.accessHash === hash(getBearerToken(request)),
        );
        if (!login?.identity)
          return yield* Effect.fail(new Error("Invalid identity access token"));
        const verifiedEmail = login.identity.emailVerified
          ? login.identity.email
          : null;
        writeJson(response, 200, {
          sub: login.identity.subject,
          name: login.identity.name,
          ...(verifiedEmail
            ? { email: verifiedEmail, email_verified: true }
            : {}),
          contact_email: login.identity.email,
          contact_email_verified: login.identity.emailVerified,
        });
      } else {
        response.writeHead(404);
        response.end();
      }
    }).pipe(
      // Includes the errors that a called function throws.
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          const error = Cause.squash(cause);
          writeJson(response, 400, {
            error: "invalid_request",
            error_description:
              error instanceof Error ? error.message : "Login failed",
          });
        }),
      ),
    );
  }

  private prune(): void {
    for (const [id, login] of this.logins) {
      if (login.expiresAt > Date.now()) continue;
      if (login.ceremony?.id) this.deps.cancel(login.id, login.ceremony.id);
      this.pending.remove(login);
      this.logins.delete(id);
    }
  }
}
