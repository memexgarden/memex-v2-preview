import { createHash, randomBytes } from "node:crypto";
import { makeSignature } from "better-auth/crypto";
import {
  authError,
  invalidSession,
  readOnlyDemoError,
} from "./session-wire.mjs";

// Paths and codes mirror common/src/features/auth/utils/extension-session-link.ts,
// which this image cannot import. Keep both in step.
const linkPath = "/api/v1/auth/extension-link";
const sessionPath = linkPath + "/session";
const missingCode = "extension_link_not_found";
const cookieName = "memex_extension_link";
const linkLifetimeSeconds = 30 * 24 * 60 * 60;

const digest = (token) => createHash("sha256").update(token).digest();

/**
 * Signs the web app and the browser extension of one browser in to each
 * other. sessions.mjs gives ambient cookies no authority; these endpoints
 * are the one narrow exception. The cookie is not a session: it holds an
 * opaque token whose digest names a link record. The record is valid while
 * the session that recorded it is. Its holder receives a new, separate
 * session only from the instance's own web origins or an allowed extension.
 */
export function createExtensionSessionLinkTransport({
  auth,
  pool,
  publicOrigin,
  sessionTransport,
  linkOrigins,
}) {
  const secure = new URL(publicOrigin).protocol === "https:";

  function cookie(value, maxAge) {
    return [
      `${cookieName}=${value}`,
      `Path=${linkPath}`,
      `Max-Age=${maxAge}`,
      "HttpOnly",
      "SameSite=Lax",
      ...(secure ? ["Secure"] : []),
    ].join("; ");
  }

  function readToken(request) {
    for (const pair of (request.headers.get("cookie") || "").split(";")) {
      const [name, value] = pair.trim().split("=", 2);
      if (name === cookieName && /^[A-Za-z0-9_-]{43}$/.test(value || ""))
        return value;
    }
    return null;
  }

  const cleared = (response) => {
    response.headers.append("set-cookie", cookie("", 0));
    return response;
  };

  async function record(request) {
    const active = await sessionTransport.accessSession(request);
    if (!active) return invalidSession();
    if (active.readOnlyDemo) return readOnlyDemoError();
    if (active.user.is_anonymous) {
      return authError(
        403,
        "extension_link_unavailable",
        "Guest sessions are not linked across the browser.",
      );
    }
    const token = randomBytes(32).toString("base64url");
    const previous = readToken(request);
    const { rowCount } = await pool.query(
      `with replaced as (
                 delete from memex_auth.extension_session_link where token_digest = $5
             )
             insert into memex_auth.extension_session_link (token_digest, user_id, source_session_id, expires_at)
             select $1, $2, $3, now() + $4::integer * interval '1 second'
              where not memex_auth.is_demo_readonly($2)`,
      [
        digest(token),
        active.user.id,
        active.session.id,
        linkLifetimeSeconds,
        previous ? digest(previous) : null,
      ],
    );
    if (!rowCount) return readOnlyDemoError();
    return new Response(null, {
      status: 204,
      headers: {
        "cache-control": "no-store",
        "set-cookie": cookie(token, linkLifetimeSeconds),
      },
    });
  }

  async function session(request) {
    if (!linkOrigins.has(request.headers.get("origin"))) {
      return authError(
        403,
        "origin_not_allowed",
        "This application cannot use the browser sign-in link.",
      );
    }
    const token = readToken(request);
    const missing = authError(
      401,
      missingCode,
      "No signed-in Memex session to link in this browser.",
    );
    if (!token) return missing;
    // A second factor carries over only from a session that verified it.
    const {
      rows: [link],
    } = await pool.query(
      `select l.user_id, s."memexProvider" as provider, coalesce(s."memexMfaVerified", false) as mfa_verified
               from memex_auth.extension_session_link l
               join memex_auth.session s on s.id = l.source_session_id and s."userId" = l.user_id
               join memex_auth."user" u on u.id = l.user_id
              where l.token_digest = $1 and l.expires_at > now() and s."expiresAt" > now()
                and not (coalesce(u."twoFactorEnabled", false) and not coalesce(s."memexMfaVerified", false))`,
      [digest(token)],
    );
    if (!link) return cleared(missing);
    const ctx = await auth.$context;
    const created = await ctx.internalAdapter.createSession(
      link.user_id,
      false,
      {
        ipAddress: request.headers.get("x-forwarded-for") || "",
        userAgent: request.headers.get("user-agent") || "",
      },
    );
    let sessionIssued = false;
    try {
      const bearer = `${created.token}.${await makeSignature(created.token, ctx.secret)}`;
      const response = await sessionTransport.sessionResponse(
        bearer,
        link.provider,
        link.mfa_verified,
      );
      sessionIssued = response.ok;
      return response;
    } finally {
      if (!sessionIssued)
        await ctx.internalAdapter.deleteSession(created.token);
    }
  }

  async function remove(request) {
    const token = readToken(request);
    if (token)
      await pool.query(
        "delete from memex_auth.extension_session_link where token_digest = $1",
        [digest(token)],
      );
    return cleared(
      new Response(null, {
        status: 204,
        headers: { "cache-control": "no-store" },
      }),
    );
  }

  async function handle(request) {
    const { pathname } = new URL(request.url);
    if (pathname === linkPath && request.method === "POST")
      return record(request);
    if (pathname === linkPath && request.method === "DELETE")
      return remove(request);
    if (pathname === sessionPath && request.method === "POST")
      return session(request);
    return null;
  }

  return { handle };
}
