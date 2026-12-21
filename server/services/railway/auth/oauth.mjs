import { createHash, randomBytes } from "node:crypto";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { oauthExchange } from "./oauth-providers.mjs";
import { readOnlyDemoError } from "./session-wire.mjs";

const callbackPath = "/api/v1/auth/callback";
const supportedProviders = new Set([
  "google",
  "github",
  "apple",
  "facebook",
  "twitter",
  "x",
  "custom:memex-chatgpt",
  "custom:memex-claude",
  "custom:memex-grok",
]);
const webCallbackPaths = new Set([
  "/auth",
  "/login",
  "/migrate",
  "/auth/callback",
  "/auth/extension-pairing",
  "/dashboard",
  "/settings",
]);
const digest = (text) => createHash("sha256").update(text).digest("base64url");
const invalid = (message, status = 400) =>
  Response.json({ code: "invalid_request", message }, { status });
const redirect = (to) =>
  new Response(null, {
    status: 303,
    headers: {
      location: String(to),
      "referrer-policy": "no-referrer",
      "cache-control": "no-store",
    },
  });

function validateReturnURL(raw, publicOrigin, trustedOrigins, registeredURLs) {
  let url;
  try {
    url = new URL(raw || "/auth", publicOrigin);
  } catch {
    return null;
  }
  if (url.username || url.password || url.hash) return null;
  const https = url.protocol === "https:";
  const loopback =
    url.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  const trustedWebOrigin =
    (https || loopback) &&
    !url.hostname.endsWith(".chromiumapp.org") &&
    [publicOrigin, ...trustedOrigins].includes(url.origin);
  if (
    trustedWebOrigin &&
    webCallbackPaths.has(url.pathname.replace(/\/$/, ""))
  ) {
    return { url: url.href, native: false };
  }
  const explicit = registeredURLs.some(
    (registered) =>
      registered.protocol === url.protocol &&
      registered.host === url.host &&
      registered.pathname === url.pathname,
  );
  if (!explicit) return null;
  // HTTPS callbacks owned by a native app (including chromiumapp.org) need
  // the same proof as an app scheme. Only registered web origins use fragments.
  if (https || loopback) return { url: url.href, native: !trustedWebOrigin };
  if (
    !["memex:", "exp:", "chrome-extension:", "moz-extension:"].includes(
      url.protocol,
    )
  )
    return null;
  return { url: url.href, native: true };
}

function copyCookies(target, source) {
  for (const cookie of source.headers.getSetCookie())
    target.headers.append("set-cookie", cookie);
  return target;
}

function stateCookies(cookieHeader, allowed) {
  return (cookieHeader || "")
    .split(";")
    .map((pair) => pair.trim())
    .filter((pair) => allowed.includes(pair.split("=", 1)[0]))
    .join("; ");
}

function oauthHeaders(request, values) {
  const headers = new Headers(values);
  const address = request.headers.get("x-forwarded-for");
  if (address) headers.set("x-forwarded-for", address);
  return headers;
}

function withSessionFragment(target, result) {
  const url = new URL(target);
  const fragment = new URLSearchParams();
  for (const key of [
    "access_token",
    "refresh_token",
    "expires_at",
    "expires_in",
    "token_type",
    "provider_token",
    "provider_refresh_token",
  ]) {
    if (result[key] != null) fragment.set(key, String(result[key]));
  }
  url.hash = fragment.toString();
  return url.href;
}

/** GoTrue clients use one provider callback and consume either a PKCE code or a
 * web-only session fragment. Better Auth owns the upstream exchange and account
 * binding. Its own cookie and PKCE state are independent of the client's proof.
 */
export function createOAuthTransport({
  auth,
  publicOrigin,
  sessionTransport,
  trustedOrigins = [],
  redirectURLs,
}) {
  const registeredURLs = [
    "memex://auth/callback",
    "memex:///auth/callback",
    ...redirectURLs,
  ]
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => new URL(value));
  const success = publicOrigin + callbackPath + "/complete";
  const failure = publicOrigin + callbackPath + "/error";

  async function store(key, value, seconds) {
    const ctx = await auth.$context;
    await ctx.internalAdapter.createVerificationValue({
      identifier: key,
      value: await symmetricEncrypt({
        key: ctx.secretConfig,
        data: JSON.stringify(value),
      }),
      expiresAt: new Date(Date.now() + seconds * 1000),
    });
  }

  async function take(key) {
    const ctx = await auth.$context;
    const entry = await ctx.internalAdapter.consumeVerificationValue(key);
    if (!entry) return null;
    return JSON.parse(
      await symmetricDecrypt({ key: ctx.secretConfig, data: entry.value }),
    );
  }

  async function begin(request, url, linking) {
    const params = url.searchParams;
    const wireProvider = params.get("provider");
    if (!supportedProviders.has(wireProvider))
      return invalid("Unknown sign-in provider");
    const provider = wireProvider === "x" ? "twitter" : wireProvider;
    const target = validateReturnURL(
      params.get("redirect_to"),
      publicOrigin,
      trustedOrigins,
      registeredURLs,
    );
    if (!target) return invalid("Unregistered sign-in return URL");
    const challenge = params.get("code_challenge");
    const method = params.get("code_challenge_method");
    if (
      (challenge || method || target.native) &&
      (method?.toUpperCase() !== "S256" ||
        !/^[A-Za-z0-9_-]{43}$/.test(challenge || ""))
    ) {
      return invalid("This callback requires S256 PKCE");
    }
    const linked = linking
      ? await sessionTransport.accessSession(request)
      : null;
    if (linking && !linked) return invalid("Sign in to link an account", 401);
    if (linked?.readOnlyDemo) return readOnlyDemoError();
    const headers = oauthHeaders(request, {
      "content-type": "application/json",
      origin: publicOrigin,
    });
    if (linked) headers.set("authorization", "Bearer " + linked.bearer);
    const body = {
      provider,
      callbackURL: success,
      errorCallbackURL: failure,
      disableRedirect: true,
      scopes: (params.get("scopes") || "").split(/[,\s]+/).filter(Boolean),
      additionalParams: Object.fromEntries(
        ["prompt", "access_type", "include_granted_scopes"]
          .filter((key) => params.has(key))
          .map((key) => [key, params.get(key)]),
      ),
    };
    if (
      provider.startsWith("custom:memex-") &&
      !target.native &&
      /^\/auth\/?$/.test(new URL(target.url).pathname)
    ) {
      body.additionalParams.redirect_to = target.url;
    }
    const endpoint = linking ? "/link-social" : "/sign-in/social";
    const start = await auth.handler(
      new Request(publicOrigin + "/api/auth" + endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      }),
    );
    if (!start.ok)
      return invalid("Cannot start sign-in with this provider", start.status);
    const { url: authorizeURL } = await start.json();
    if (!authorizeURL)
      return invalid("The provider returned no authorization URL", 502);
    const state = new URL(authorizeURL).searchParams.get("state");
    if (!state) return invalid("Missing authorization state", 502);
    const ctx = await auth.$context;
    const cookieNames = ["state", "oauth_state"].map(
      (name) => ctx.createAuthCookie(name).name,
    );
    const flow = {
      provider,
      wireProvider,
      target: target.url,
      challenge,
      cookieNames,
    };
    if (linked) {
      flow.linkBearer = linked.bearer;
      if (challenge) {
        // A native HTTP client and the system browser have distinct
        // cookie jars. Bind link completion to the initiating app's
        // verifier before giving this saved state cookie to Better Auth.
        const issued = start.headers
          .getSetCookie()
          .map((cookie) => cookie.split(";", 1)[0])
          .join("; ");
        flow.linkStateCookie = stateCookies(issued, cookieNames);
      }
    }
    await store("memex:oauth:state:" + digest(state), flow, 600);
    const response = linking
      ? Response.json({ provider: wireProvider, url: authorizeURL })
      : redirect(authorizeURL);
    return copyCookies(response, start);
  }

  async function convertResponse(response, exchange, wireProvider) {
    const context = {
      provider: wireProvider,
      providerToken: exchange.providerToken,
      providerRefreshToken: exchange.providerRefreshToken,
    };
    // Better Auth labels its bodyless OAuth redirect as JSON too.
    if (
      response.ok &&
      response.headers.get("content-type")?.includes("application/json")
    ) {
      const body = await response.clone().json();
      if (body?.twoFactorRedirect)
        return sessionTransport.challengeResponse(response, context);
    }
    const token = response.headers.get("set-auth-token");
    if (!token) return invalid("The sign-in did not establish a session", 401);
    return sessionResult(token, context);
  }

  async function sessionResult(
    bearer,
    { provider, providerToken, providerRefreshToken },
  ) {
    const response = await sessionTransport.sessionResponse(bearer, provider);
    if (!response.ok || (!providerToken && !providerRefreshToken))
      return response;
    const body = await response.json();
    if (providerToken) body.provider_token = providerToken;
    if (providerRefreshToken)
      body.provider_refresh_token = providerRefreshToken;
    return Response.json(body, { headers: { "cache-control": "no-store" } });
  }

  async function complete(request, flow, query, cookies) {
    // Better Auth's canonical callback path uses the registered provider ID
    // verbatim, including the colon in custom:memex-*.
    const endpoint = publicOrigin + "/api/auth/callback/" + flow.provider;
    const observed = { provider: flow.provider };
    const result = await oauthExchange.run(observed, () =>
      auth.handler(
        new Request(endpoint + "?" + query, {
          headers: oauthHeaders(request, { cookie: cookies }),
        }),
      ),
    );
    const location = result.headers.get("location");
    if (flow.linkBearer && location === success) {
      return sessionResult(flow.linkBearer, {
        ...observed,
        provider: flow.wireProvider,
      });
    }
    if (result.status >= 400 || (location && location !== success)) {
      return invalid("Provider sign-in could not be completed", 401);
    }
    return convertResponse(result, observed, flow.wireProvider);
  }

  async function callback(request, url) {
    if (request.method === "POST") {
      // Apple uses form_post. A same-origin GET restores the SameSite=Lax
      // OAuth state cookie before Better Auth verifies it.
      const target = new URL(callbackPath, publicOrigin);
      const posted = await request.formData();
      for (const name of [
        "state",
        "code",
        "error",
        "error_description",
        "user",
        "iss",
      ]) {
        const value = posted.get(name);
        if (typeof value === "string") target.searchParams.set(name, value);
      }
      return redirect(target);
    }
    const state = url.searchParams.get("state");
    if (!state || state.length > 512)
      return invalid("Missing authorization state");
    const flow = await take("memex:oauth:state:" + digest(state));
    if (!flow)
      return invalid("This sign-in has expired or was already completed");
    const cookies =
      flow.linkStateCookie ||
      stateCookies(request.headers.get("cookie"), flow.cookieNames);
    const target = new URL(flow.target);
    if (flow.challenge) {
      const code = randomBytes(32).toString("base64url");
      // Exchange the provider callback only after proof. In particular,
      // linked accounts must never be attached merely by opening a URL.
      await store(
        "memex:oauth:code:" + digest(code + ":" + flow.challenge),
        {
          flow,
          query: url.searchParams.toString(),
          cookies,
        },
        300,
      );
      target.searchParams.set("code", code);
      return redirect(target);
    }
    const result = await complete(
      request,
      flow,
      url.searchParams.toString(),
      cookies,
    );
    const body = await result.json();
    if (result.ok) return redirect(withSessionFragment(target, body));
    if (body.code === "mfa_required" && body.challenge) {
      target.hash = new URLSearchParams({
        mfa_required: "1",
        challenge: body.challenge,
        error: "mfa_required",
        error_description:
          "Two-factor verification is required to sign in to this account.",
      }).toString();
    } else {
      target.hash = new URLSearchParams({
        error: "access_denied",
        error_description: body.message,
      }).toString();
    }
    return redirect(target);
  }

  async function redeem(request) {
    const body = await request.json().catch(() => null);
    const code = body?.auth_code;
    const verifier = body?.code_verifier;
    if (
      typeof code !== "string" ||
      !/^[A-Za-z0-9_-]{43}$/.test(code) ||
      typeof verifier !== "string" ||
      !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)
    ) {
      return invalid("Invalid sign-in proof");
    }
    const record = await take(
      "memex:oauth:code:" + digest(code + ":" + digest(verifier)),
    );
    if (!record) return invalid("Invalid or expired sign-in code", 401);
    return complete(request, record.flow, record.query, record.cookies);
  }

  async function signInWithIdToken(request) {
    const body = await request.json().catch(() => null);
    const provider = body?.provider;
    const token = body?.id_token;
    const nonce = body?.nonce;
    if (
      provider !== "google" ||
      typeof token !== "string" ||
      !token ||
      token.length > 16000 ||
      (nonce != null && (typeof nonce !== "string" || nonce.length > 1024))
    ) {
      return invalid("A Google ID token is required");
    }
    const result = await auth.handler(
      new Request(publicOrigin + "/api/auth/sign-in/social", {
        method: "POST",
        headers: oauthHeaders(request, {
          origin: publicOrigin,
          "content-type": "application/json",
        }),
        body: JSON.stringify({ provider, idToken: { token, nonce } }),
      }),
    );
    if (!result.ok)
      return invalid("Google sign-in could not be verified", result.status);
    return convertResponse(result, { provider }, provider);
  }

  return {
    async handle(request) {
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/api/v1/auth/authorize")
        return begin(request, url, false);
      if (
        request.method === "GET" &&
        url.pathname === "/api/v1/auth/user/identities/authorize"
      )
        return begin(request, url, true);
      if (
        ["GET", "POST"].includes(request.method) &&
        url.pathname === callbackPath
      )
        return callback(request, url);
      if (request.method === "POST" && url.pathname === "/api/v1/auth/token") {
        if (url.searchParams.get("grant_type") === "pkce")
          return redeem(request);
        if (url.searchParams.get("grant_type") === "id_token")
          return signInWithIdToken(request);
      }
      return null;
    },
  };
}
