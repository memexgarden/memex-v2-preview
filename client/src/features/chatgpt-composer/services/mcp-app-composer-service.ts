import { Effect } from "effect";
import type { McpAppConnection } from "@/features/auth/types";
import type {
  ComposerAttachment,
  ComposerContext,
  ComposerServiceInterface,
} from "../types";

const RESPONSE_TIMEOUT_MS = 30_000;

interface McpAppComposerServiceDeps {
  connection: McpAppConnection;
}

export class McpAppComposerService implements ComposerServiceInterface {
  constructor(private readonly deps: McpAppComposerServiceDeps) {}

  private request(
    method: "getContext" | "updateContext",
    content?: ComposerAttachment[],
  ): Effect.Effect<ComposerContext, unknown> {
    const { parentOrigin, nonce } = this.deps.connection;
    return Effect.callback<ComposerContext, unknown>((resume) => {
      const id = crypto.randomUUID();
      const handleMessage = (event: MessageEvent) => {
        if (
          event.source !== window.parent ||
          event.origin !== parentOrigin ||
          event.data?.type !== "MEMEX_MCP_COMPOSER_RESPONSE" ||
          event.data?.nonce !== nonce ||
          event.data?.id !== id
        ) {
          return;
        }
        stopListening();
        resume(
          event.data.error
            ? Effect.fail(new Error(event.data.error))
            : Effect.succeed(event.data.result),
        );
      };
      const stopListening = () =>
        window.removeEventListener("message", handleMessage);
      window.addEventListener("message", handleMessage);
      try {
        window.parent.postMessage(
          { type: "MEMEX_MCP_COMPOSER_REQUEST", nonce, id, method, content },
          parentOrigin,
        );
      } catch (error) {
        stopListening();
        resume(Effect.fail(error));
      }
      return Effect.sync(stopListening);
    }).pipe(
      Effect.timeoutOrElse({
        duration: RESPONSE_TIMEOUT_MS,
        orElse: () =>
          Effect.fail(
            new Error(
              "The composer did not respond. Reopen Memex and try again.",
            ),
          ),
      }),
    );
  }

  getContext(): Effect.Effect<ComposerContext, unknown> {
    return this.request("getContext");
  }

  updateContext(content: ComposerAttachment[]): Effect.Effect<void, unknown> {
    return Effect.asVoid(this.request("updateContext", content));
  }
}
