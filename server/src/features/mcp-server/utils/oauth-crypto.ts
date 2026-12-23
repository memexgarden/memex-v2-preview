import { Buffer } from "node:buffer";

export function constantTimeEquals(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  const maxLength = Math.max(left.length, right.length);

  let diff = left.length ^ right.length;
  for (let index = 0; index < maxLength; index++) {
    diff |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }

  return diff === 0;
}

export function generateOpaqueToken(byteLength = 32): string {
  return Buffer.from(
    crypto.getRandomValues(new Uint8Array(byteLength)),
  ).toString("base64url");
}

export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Buffer.from(digest).toString("base64url");
}

export async function verifyPkceCodeVerifier(params: {
  codeVerifier: string;
  expectedCodeChallenge: string;
  method: string;
}): Promise<boolean> {
  if (params.method !== "S256") {
    return false;
  }

  const actualChallenge = await sha256(params.codeVerifier);
  return constantTimeEquals(actualChallenge, params.expectedCodeChallenge);
}
