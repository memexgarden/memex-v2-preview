import { Effect } from "effect";
import type { IncomingMessage } from "node:http";
import { attempt } from "./subscription-credential-helpers";

/** Reads the short form body of a login request. */
export function readLoginForm(
  request: IncomingMessage,
): Effect.Effect<URLSearchParams, unknown> {
  return attempt(async () => {
    if (
      !request.headers["content-type"]?.startsWith(
        "application/x-www-form-urlencoded",
      )
    )
      throw new Error("Expected form data");
    let body = "";
    for await (const chunk of request) {
      body += chunk.toString();
      if (body.length > 8192) throw new Error("Request too large");
    }
    return new URLSearchParams(body);
  });
}
