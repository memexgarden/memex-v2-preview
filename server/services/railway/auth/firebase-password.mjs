import { createCipheriv, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const deriveKey = promisify(scrypt);
// GoTrue's Firebase migration stores the original salt, salt separator and
// signing key in its versioned PHC string. Password bytes must not be normalized.
const format =
  /^\$fbscrypt\$v=1,n=(\d+),r=(\d+),p=(\d+)(?:,ss=([A-Za-z0-9+/=]+))?,sk=([A-Za-z0-9+/=]+)\$([A-Za-z0-9+/=]+)\$([A-Za-z0-9+/=]+)$/;

export async function verifyFirebasePassword(hash, password) {
  const match = format.exec(hash);
  if (!match) return false;
  const [, exponent, rounds, threads, separator, signer, salt, encoded] = match;
  const N = 2 ** Number(exponent);
  const r = Number(rounds);
  const p = Number(threads);
  if (N < 2 || r < 1 || p < 1 || p > 8 || 128 * N * r > 128 * 1024 * 1024)
    return false;
  const saltBytes = Buffer.concat([
    Buffer.from(salt, "base64"),
    Buffer.from(separator || "", "base64"),
  ]);
  const key = await deriveKey(password, saltBytes, 32, {
    N,
    r,
    p,
    maxmem: 160 * 1024 * 1024,
  });
  const cipher = createCipheriv("aes-256-ctr", key, Buffer.alloc(16));
  const result = Buffer.concat([
    cipher.update(Buffer.from(signer, "base64")),
    cipher.final(),
  ]);
  const expected = Buffer.from(encoded, "base64");
  return (
    result.length > 0 &&
    result.length === expected.length &&
    timingSafeEqual(result, expected)
  );
}
