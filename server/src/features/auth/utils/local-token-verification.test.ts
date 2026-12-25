import { generateKeyPairSync } from "node:crypto";
import jwt from "jsonwebtoken";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyAccessTokenClaimsLocally } from "./local-token-verification";

const ORIGIN = "https://memex.example.com";
const { privateKey, publicKey } = generateKeyPairSync("ec", {
  namedCurve: "P-256",
});

const signToken = (key = privateKey) =>
  jwt.sign(
    {
      role: "authenticated",
      session_id: "33333333-3333-4333-8333-333333333333",
    },
    key,
    {
      algorithm: "ES256",
      audience: "authenticated",
      expiresIn: 60,
      issuer: `${ORIGIN}/api/v1/auth`,
      subject: "22222222-2222-4222-8222-222222222222",
    },
  );

describe("local access token verification", () => {
  beforeEach(() => {
    vi.stubEnv("MEMEX_PUBLIC_ORIGIN", ORIGIN);
    vi.stubEnv(
      "MEMEX_AUTH_PUBLIC_KEY",
      publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    );
    // The session of a valid token cannot be read.
    vi.stubEnv("MEMEX_DIRECT_DATABASE_URL", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("answers with a refusal for a token of another key", async () => {
    const other = generateKeyPairSync("ec", { namedCurve: "P-256" });
    expect(
      await verifyAccessTokenClaimsLocally(signToken(other.privateKey)),
    ).toMatchObject({ userId: null, error: { message: "invalid signature" } });
  });

  it("rejects when it cannot read the session of a valid token", async () => {
    await expect(verifyAccessTokenClaimsLocally(signToken())).rejects.toThrow(
      "Direct database URL is missing",
    );
  });
});
