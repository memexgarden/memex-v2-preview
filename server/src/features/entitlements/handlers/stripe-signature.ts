import { Effect } from "effect";

export const DEFAULT_STRIPE_SIGNATURE_TOLERANCE_SECONDS = 300;

const STRICT_INTEGER_PATTERN = /^\d+$/;
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;

function getStripeSignatureTimestamp(header: string): string | null {
  const timestamps = header
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.startsWith("t="))
    .map((part) => part.slice(2));

  if (timestamps.length !== 1) {
    return null;
  }

  return timestamps[0] ?? null;
}

function parseStripeSignatureTimestampSeconds(raw: string): number | null {
  if (!STRICT_INTEGER_PATTERN.test(raw)) {
    return null;
  }

  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return null;
  }

  return parsed;
}

function getStripeSignatureValues(header: string): string[] {
  return header
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.startsWith("v1="))
    .map((part) => part.slice(3))
    .filter((value) => value.length > 0);
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
  if (!SHA256_HEX_PATTERN.test(hex)) {
    return null;
  }

  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

function importSigningKey(
  secret: string,
  usage: "sign" | "verify",
): Effect.Effect<CryptoKey, unknown> {
  return Effect.tryPromise({
    try: () =>
      crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        [usage],
      ),
    catch: (error) => error,
  });
}

export function computeStripeSignature(params: {
  secret: string;
  timestamp: string;
  rawBody: string;
}): Effect.Effect<string, unknown> {
  return Effect.gen(function* () {
    const key = yield* importSigningKey(params.secret, "sign");
    const signature = yield* Effect.tryPromise({
      try: () =>
        crypto.subtle.sign(
          "HMAC",
          key,
          new TextEncoder().encode(`${params.timestamp}.${params.rawBody}`),
        ),
      catch: (error) => error,
    });
    return bytesToHex(new Uint8Array(signature));
  });
}

export function verifyStripeSignature(params: {
  rawBody: string;
  signatureHeader: string;
  webhookSecret: string;
  toleranceSeconds?: number;
  nowSeconds?: number;
}): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    const timestampRaw = getStripeSignatureTimestamp(params.signatureHeader);
    const signatures = getStripeSignatureValues(params.signatureHeader);
    if (!timestampRaw || signatures.length === 0) {
      return false;
    }

    const timestampSeconds = parseStripeSignatureTimestampSeconds(timestampRaw);
    const toleranceSeconds =
      params.toleranceSeconds ?? DEFAULT_STRIPE_SIGNATURE_TOLERANCE_SECONDS;
    const nowSeconds = params.nowSeconds ?? Math.floor(Date.now() / 1000);
    if (
      timestampSeconds === null ||
      !Number.isFinite(toleranceSeconds) ||
      toleranceSeconds < 0 ||
      !Number.isFinite(nowSeconds) ||
      Math.abs(nowSeconds - timestampSeconds) > toleranceSeconds
    ) {
      return false;
    }

    const key = yield* importSigningKey(params.webhookSecret, "verify");
    const signedPayload = new TextEncoder().encode(
      `${timestampRaw}.${params.rawBody}`,
    );

    let matched = false;
    for (const signature of signatures) {
      const signatureBytes = hexToBytes(signature);
      if (!signatureBytes) {
        continue;
      }
      const valid = yield* Effect.tryPromise({
        try: () =>
          crypto.subtle.verify("HMAC", key, signatureBytes, signedPayload),
        catch: (error) => error,
      });
      if (valid) {
        matched = true;
      }
    }

    return matched;
  });
}
