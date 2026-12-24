import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { McpAppConnection } from "../types";
import type { McpAppSessionServiceInterface } from "./types";

export type { McpAppConnection } from "../types";

const CONFIRM_ACCOUNT_TIMEOUT_MS = 30_000;

export function getMcpAppConnection(): McpAppConnection | null {
  if (typeof window === "undefined" || window.parent === window) {
    return null;
  }
  const params = new URLSearchParams(window.location.search);
  const frameNamePrefix = "memex-mcp-app:";
  let connection: McpAppConnection;
  if (params.get("mcpApp") === "1") {
    connection = {
      parentOrigin: params.get("parentOrigin") ?? "",
      nonce: params.get("nonce") ?? "",
    };
  } else if (window.name.startsWith(frameNamePrefix)) {
    connection = JSON.parse(window.name.slice(frameNamePrefix.length));
  } else {
    return null;
  }
  if (
    connection.parentOrigin !== window.location.origin ||
    window.parent.location.origin !== window.location.origin ||
    !/^[a-f0-9-]{36}$/i.test(connection.nonce)
  ) {
    throw new Error("Invalid Memex app connection");
  }
  return connection;
}
export class McpAppSessionService implements McpAppSessionServiceInterface {
  constructor(private readonly deps: { connection: McpAppConnection }) {
    window.name = `memex-mcp-app:${JSON.stringify(deps.connection)}`;
  }
  confirmAccount(currentUserId: string | null): Promise<void> {
    const { parentOrigin, nonce } = this.deps.connection;
    const readAccount = Effect.callback<unknown>((resume) => {
      const stopListening = () =>
        window.removeEventListener("message", handleMessage);
      const handleMessage = (event: MessageEvent) => {
        if (
          event.source === window.parent &&
          event.origin === parentOrigin &&
          event.data?.type === "MEMEX_MCP_APP_SESSION" &&
          event.data?.nonce === nonce
        ) {
          stopListening();
          resume(Effect.succeed(event.data.userId));
        }
      };
      window.addEventListener("message", handleMessage);
      window.parent.postMessage(
        { type: "MEMEX_MCP_APP_READY", nonce },
        parentOrigin,
      );
      return Effect.sync(stopListening);
    });
    return runBoundaryEffect(
      readAccount.pipe(
        Effect.timeoutOrElse({
          duration: CONFIRM_ACCOUNT_TIMEOUT_MS,
          orElse: () => Effect.fail(new Error("Memex app sign-in timed out")),
        }),
        Effect.flatMap((userId) =>
          currentUserId && userId === currentUserId
            ? Effect.void
            : Effect.fail(new Error("Memex app session account mismatch")),
        ),
      ),
    );
  }
  notify(
    type: "MEMEX_MCP_APP_AUTHENTICATED" | "MEMEX_MCP_APP_AUTH_ERROR",
  ): void {
    window.parent.postMessage(
      {
        type,
        nonce: this.deps.connection.nonce,
      },
      this.deps.connection.parentOrigin,
    );
  }
}
