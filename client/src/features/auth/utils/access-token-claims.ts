import { isResponseObject } from "@app/common/features/core/utils/response-object";

function accessTokenClaims(token: string): unknown {
  const [, payload] = token.split(".");
  if (!payload) throw new Error("Invalid Memex access token.");
  return JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
}

export function accessTokenExpiry(token: string): number {
  const claims = accessTokenClaims(token);
  return isResponseObject(claims) && typeof claims.exp === "number"
    ? claims.exp
    : 0;
}

/** The account that an access token belongs to. */
export function accessTokenUserId(token: string): string | undefined {
  const claims = accessTokenClaims(token);
  return isResponseObject(claims) && typeof claims.sub === "string"
    ? claims.sub
    : undefined;
}

/** The Memex Auth session that issued an access token. */
export function accessTokenSessionId(token: string): string {
  const claims = accessTokenClaims(token);
  if (
    !isResponseObject(claims) ||
    typeof claims.session_id !== "string" ||
    !claims.session_id
  ) {
    throw new Error("The Memex access token names no session.");
  }
  return claims.session_id;
}
