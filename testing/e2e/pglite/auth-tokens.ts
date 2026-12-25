import {
  createHmac,
  generateKeyPairSync,
  sign,
  timingSafeEqual,
  verify,
} from "node:crypto";

type Claims = Record<string, unknown> & {
  sub: string;
  session_id: string;
  exp: number;
};

const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
const readClaims = (token: string): Claims =>
  JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());

/**
 * Lite signs its tokens with a shared secret. The Memex server accepts only a
 * token that its auth service signed with an EC key. This is the key of the
 * test app: clients get tokens of this key, and Lite gets its own ones back.
 */
export function createAuthTokens({
  issuer,
  liteSecret,
}: {
  issuer: string;
  liteSecret: string;
}) {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  const ecKey = { dsaEncoding: "ieee-p1363" } as const;
  const signForLite = (content: string) =>
    createHmac("sha256", liteSecret).update(content).digest();
  const split = (token: string) => {
    const end = token.lastIndexOf(".");
    return {
      content: token.slice(0, end),
      signature: Buffer.from(token.slice(end + 1), "base64url"),
    };
  };

  return {
    /** The value of MEMEX_AUTH_PUBLIC_KEY. */
    publicKey: publicKey
      .export({ format: "der", type: "spki" })
      .toString("base64"),
    /** Signs the claims of a new Lite token for the client. */
    issue(liteToken: string): { claims: Claims; token: string } {
      const { content, signature } = split(liteToken);
      if (!timingSafeEqual(signForLite(content), signature))
        throw new Error("Lite issued a token with another secret");
      const claims = { ...readClaims(liteToken), iss: issuer };
      const issued = `${encode({ alg: "ES256", typ: "JWT" })}.${encode(claims)}`;
      const issuedSignature = sign("sha256", Buffer.from(issued), {
        key: privateKey,
        ...ecKey,
      });
      return {
        claims,
        token: `${issued}.${issuedSignature.toString("base64url")}`,
      };
    },
    /** The Lite token of a token from `issue`, or null for any other value. */
    toLite(token: string): string | null {
      if (token.split(".").length !== 3) return null;
      const { content, signature } = split(token);
      const isIssued = verify(
        "sha256",
        Buffer.from(content),
        { key: publicKey, ...ecKey },
        signature,
      );
      if (!isIssued) return null;
      const lite = `${encode({ alg: "HS256", typ: "JWT" })}.${encode(readClaims(token))}`;
      return `${lite}.${signForLite(lite).toString("base64url")}`;
    },
  };
}
