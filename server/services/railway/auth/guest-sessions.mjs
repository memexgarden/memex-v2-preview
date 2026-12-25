import { createHmac, randomBytes } from "node:crypto";
import { Effect } from "effect";
import { makeSignature } from "better-auth/crypto";
import { attempt } from "./operation.mjs";
import { invalidSession } from "./session-wire.mjs";

const pepper = (secret) =>
  createHmac("sha256", secret).update("memex.gotrue-guest-proof.v1").digest();
export const isLegacyGuestProof = (value) =>
  typeof value === "string" && value.length === 12 && /^[a-z0-9]+$/.test(value);

// GoTrue v1 guest sessions were imported into guest_session_handoff with an
// HMAC of their 12-character refresh token. A guest device exchanges that
// token once for a Better Auth session.
export const exchangeGuestProof = Effect.fnUntraced(function* ({
  accountStorage,
  auth,
  proof,
  encodeSession,
}) {
  const ctx = yield* attempt(() => auth.$context);
  const digest = createHmac("sha256", pepper(ctx.secret))
    .update(proof)
    .digest();
  return yield* accountStorage.runGuestHandoffTransaction((transaction) =>
    Effect.gen(function* () {
      const handoff = yield* transaction.findHandoff(digest);
      if (!handoff) return invalidSession();
      const token = randomBytes(32).toString("base64url");
      const session = yield* transaction.createGuestSession({
        token,
        handoff,
        expiresIn: ctx.sessionConfig.expiresIn,
      });
      yield* transaction.consumeProof({
        sourceSessionId: handoff.source_session_id,
        sessionId: session.id,
      });
      const user = yield* transaction.getWireUser(handoff.user_id, "anonymous");
      const bearer =
        token + "." + (yield* attempt(() => makeSignature(token, ctx.secret)));
      // Only a complete response commits and burns the sole proof.
      return user?.is_anonymous
        ? encodeSession(user, session, bearer, false)
        : invalidSession();
    }),
  );
});
