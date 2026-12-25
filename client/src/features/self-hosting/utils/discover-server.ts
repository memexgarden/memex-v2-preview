import { Effect } from "effect";
import type { MemexInstanceDiscovery } from "@app/common/features/self-hosting/utils/contracts";
import { discoverMemexInstance } from "@app/common/features/self-hosting/utils/discover-instance";
import { attempt } from "./attempt";
import { createServerError } from "./server-error";

/** Reads what a server says about itself, or explains why it cannot be used. */
export function discoverServer(
  publicOrigin: string,
): Effect.Effect<MemexInstanceDiscovery, unknown> {
  return attempt(() => discoverMemexInstance(publicOrigin)).pipe(
    Effect.mapError((error) =>
      explainDiscoveryFailure(new URL(publicOrigin).host, error),
    ),
  );
}

function explainDiscoveryFailure(host: string, cause: unknown): unknown {
  if (!(cause instanceof Error)) return cause;
  const notMemexServer = `${host} is not a Memex server. Check the address.`;
  if (cause instanceof SyntaxError) {
    return createServerError(notMemexServer, {
      code: "DISCOVERY_NOT_JSON",
      cause,
    });
  }
  if ("issues" in cause && Array.isArray(cause.issues)) {
    // Other JSON has no server ID, so the check complains about it.
    const hasServerId = !cause.issues.some(
      ({ path }: { path: unknown[] }) =>
        !path.length || path[0] === "instanceId",
    );
    return hasServerId
      ? createServerError(
          `${host} is a Memex server, but this version of Memex cannot connect to it. Update Memex and the server, then try again.`,
          { code: "DISCOVERY_UNKNOWN_FORMAT", cause },
        )
      : createServerError(notMemexServer, {
          code: "DISCOVERY_OTHER_JSON",
          cause,
        });
  }
  // The shared discovery gives these reasons only as text.
  const status = Number(/ failed with HTTP (\d+)$/.exec(cause.message)?.[1]);
  if (status === 401 || status === 403) {
    // A password page or a proxy can stand before a Memex server.
    return createServerError(
      `${host} did not allow access. Check the address, or ask the person who runs the server for help.`,
      { code: "DISCOVERY_NO_ACCESS", status, cause },
    );
  }
  if (status) {
    return isTemporaryStatus(status)
      ? createServerError(
          `${host} has a problem at the moment. Try again later.`,
          { code: "DISCOVERY_SERVER_PROBLEM", status, cause },
        )
      : createServerError(notMemexServer, {
          code: "DISCOVERY_REFUSED",
          status,
          cause,
        });
  }
  const otherAddress = /^Instance advertises (.+), not /.exec(cause.message);
  if (otherAddress) {
    return createServerError(
      `The Memex server at ${host} uses another address: ${otherAddress[1]}. Enter that address.`,
      { code: "DISCOVERY_OTHER_ADDRESS", cause },
    );
  }
  if (cause.message.startsWith("The instance must serve all")) {
    return createServerError(
      `The Memex server at ${host} is not set up correctly. Ask the person who runs it for help.`,
      { code: "DISCOVERY_OTHER_ENDPOINTS", cause },
    );
  }
  return cause;
}

/** A server can answer these for a short time, whatever runs on it. */
const isTemporaryStatus = (status: number) =>
  status >= 500 || status === 408 || status === 429;
