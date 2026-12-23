import { describe, expect, test } from "vitest";
import { accessTokenExpiry, accessTokenSessionId } from "./access-token-claims";

const token = (claims: unknown) =>
  `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;

describe("access token claims", () => {
  test("reads the session and the expiry of a base64url token", () => {
    // These characters give "-" and "_" in base64url.
    const value = token({ session_id: "session-1", exp: 42, name: "??>>~~" });

    expect(value).toMatch(/[-_]/);
    expect(accessTokenSessionId(value)).toBe("session-1");
    expect(accessTokenExpiry(value)).toBe(42);
  });

  test("gives expiry 0 when the token has no numeric expiry", () => {
    expect(accessTokenExpiry(token({ exp: "42" }))).toBe(0);
    expect(accessTokenExpiry(token(null))).toBe(0);
  });

  test.each([{}, { session_id: "" }, { session_id: 1 }, null])(
    "rejects the claims %j without a session",
    (claims) => {
      expect(() => accessTokenSessionId(token(claims))).toThrow(
        "The Memex access token names no session.",
      );
    },
  );

  test("rejects a value that is not a token", () => {
    expect(() => accessTokenExpiry("value")).toThrow(
      "Invalid Memex access token.",
    );
  });
});
