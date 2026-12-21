import { createHmac, randomBytes } from "node:crypto";
import { makeSignature } from "better-auth/crypto";
import { invalidSession } from "./session-wire.mjs";

const pepper = (secret) =>
  createHmac("sha256", secret).update("memex.gotrue-guest-proof.v1").digest();
export const isLegacyGuestProof = (value) =>
  typeof value === "string" && value.length === 12 && /^[a-z0-9]+$/.test(value);

// GoTrue v1 guest sessions were imported into guest_session_handoff with an
// HMAC of their 12-character refresh token. A guest device exchanges that
// token once for a Better Auth session.
export async function exchangeGuestProof({
  accountStorage,
  auth,
  proof,
  encodeSession,
}) {
  const ctx = await auth.$context;
  const digest = createHmac("sha256", pepper(ctx.secret))
    .update(proof)
    .digest();
  return accountStorage.runGuestHandoffTransaction(async (transaction) => {
    const handoff = await transaction.findHandoff(digest);
    if (!handoff) {
      await transaction.finish(false);
      return invalidSession();
    }
    const token = randomBytes(32).toString("base64url");
    const session = await transaction.createGuestSession({
      token,
      handoff,
      expiresIn: ctx.sessionConfig.expiresIn,
    });
    await transaction.consumeProof({
      sourceSessionId: handoff.source_session_id,
      sessionId: session.id,
    });
    const user = await transaction.getWireUser(handoff.user_id, "anonymous");
    const bearer = token + "." + (await makeSignature(token, ctx.secret));
    const response = user?.is_anonymous
      ? encodeSession(user, session, bearer, false)
      : invalidSession();
    // Build the entire client response before burning its sole proof.
    await transaction.finish(response.ok);
    return response;
  });
}
