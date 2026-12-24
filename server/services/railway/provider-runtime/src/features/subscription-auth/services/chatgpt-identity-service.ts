import { Effect } from "effect";
import { createPublicKey, verify } from "node:crypto";
import type {
  ChatgptIdentity,
  ChatgptIdentityServiceInterface,
} from "../types";
import { readProviderAccount } from "../utils/read-provider-account";

const ISSUER = "https://auth.openai.com";
// The audience of the pinned official Codex CLI we launch, not a Memex client ID.
const CODEX_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";

type Jwk = {
  kty?: string;
  n?: string;
  e?: string;
  [key: string]: unknown;
};

interface SigningKeys {
  keys: (Jwk & { kid: string; use?: string; alg?: string })[];
}

function readIdToken(credential: string): { parts: string[]; keyId: string } {
  // Only accept the isolated home produced by our own fresh CLI login.
  // This method must never be exposed as an endpoint accepting uploaded tokens.
  const bundle = JSON.parse(credential);
  const file = bundle.files?.find(
    (entry: { path: string }) => entry.path === "auth.json",
  );
  if (!file) throw new Error("ChatGPT login did not produce credentials");
  const auth = JSON.parse(Buffer.from(file.content, "base64").toString());
  const token = auth.tokens?.id_token;
  if (typeof token !== "string") throw new Error("Missing ChatGPT ID token");
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Invalid ChatGPT ID token");
  const header = JSON.parse(Buffer.from(parts[0], "base64url").toString());
  if (header.alg !== "RS256" || typeof header.kid !== "string") {
    throw new Error("Unsupported ChatGPT signing key");
  }
  return { parts, keyId: header.kid };
}

function readIdentity(
  { parts, keyId }: ReturnType<typeof readIdToken>,
  jwks: SigningKeys,
  startedAt: number,
): ChatgptIdentity {
  const key = jwks.keys.find(
    (candidate) =>
      candidate.kid === keyId &&
      candidate.kty === "RSA" &&
      candidate.use === "sig" &&
      (!candidate.alg || candidate.alg === "RS256"),
  );
  if (
    !key ||
    !verify(
      "RSA-SHA256",
      Buffer.from(`${parts[0]}.${parts[1]}`),
      createPublicKey({ key, format: "jwk" }),
      Buffer.from(parts[2], "base64url"),
    )
  )
    throw new Error("ChatGPT identity signature could not be verified");
  const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString());
  const now = Date.now() / 1000;
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (
    claims.iss !== ISSUER ||
    !audiences.includes(CODEX_CLIENT_ID) ||
    (claims.azp !== undefined && claims.azp !== CODEX_CLIENT_ID) ||
    (audiences.length > 1 && claims.azp !== CODEX_CLIENT_ID) ||
    typeof claims.exp !== "number" ||
    claims.exp <= now ||
    typeof claims.iat !== "number" ||
    claims.iat < startedAt / 1000 - 60 ||
    claims.iat > now + 60 ||
    (claims.nbf !== undefined &&
      (typeof claims.nbf !== "number" || claims.nbf > now + 60)) ||
    typeof claims.sub !== "string" ||
    !claims.sub.trim()
  ) {
    throw new Error("ChatGPT identity claims did not match this login");
  }
  const profile = claims["https://api.openai.com/profile"];
  const email =
    typeof claims.email === "string" ? claims.email : profile?.email;
  return {
    subject: claims.sub,
    email: typeof email === "string" && email.length <= 320 ? email : null,
    emailVerified: claims.email_verified === true,
    name: typeof claims.name === "string" ? claims.name : null,
  };
}

export class ChatgptIdentityService implements ChatgptIdentityServiceInterface {
  verifyLogin(
    credential: string,
    startedAt: number,
  ): Effect.Effect<ChatgptIdentity, unknown> {
    return Effect.gen(function* () {
      const token = yield* Effect.try({
        try: () => readIdToken(credential),
        catch: (error) => error,
      });
      const jwks = yield* readProviderAccount({
        url: `${ISSUER}/.well-known/jwks.json`,
        refused: "Cannot fetch ChatGPT signing keys",
      });
      return yield* Effect.try({
        try: () => readIdentity(token, jwks as SigningKeys, startedAt),
        catch: (error) => error,
      });
    });
  }
}
