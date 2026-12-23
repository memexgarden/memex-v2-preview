import type { McpAppConnection } from "@/features/auth/types";
import type {
  ComposerAttachment,
  ComposerContext,
  ComposerServiceInterface,
} from "../types";

interface McpAppComposerServiceDeps {
  connection: McpAppConnection;
}

export class McpAppComposerService implements ComposerServiceInterface {
  constructor(private readonly deps: McpAppComposerServiceDeps) {}

  private request(
    method: "getContext" | "updateContext",
    content?: ComposerAttachment[],
  ): Promise<ComposerContext> {
    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID();
      const cleanup = () => {
        window.clearTimeout(timeout);
        window.removeEventListener("message", handleMessage);
      };
      const handleMessage = (event: MessageEvent) => {
        if (
          event.source !== window.parent ||
          event.origin !== this.deps.connection.parentOrigin ||
          event.data?.type !== "MEMEX_MCP_COMPOSER_RESPONSE" ||
          event.data?.nonce !== this.deps.connection.nonce ||
          event.data?.id !== id
        ) {
          return;
        }
        cleanup();
        if (event.data.error) {
          reject(new Error(event.data.error));
        } else {
          resolve(event.data.result);
        }
      };
      const timeout = window.setTimeout(() => {
        cleanup();
        reject(
          new Error(
            "The composer did not respond. Reopen Memex and try again.",
          ),
        );
      }, 30000);
      window.addEventListener("message", handleMessage);
      window.parent.postMessage(
        {
          type: "MEMEX_MCP_COMPOSER_REQUEST",
          nonce: this.deps.connection.nonce,
          id,
          method,
          content,
        },
        this.deps.connection.parentOrigin,
      );
    });
  }

  getContext(): Promise<ComposerContext> {
    return this.request("getContext");
  }

  async updateContext(content: ComposerAttachment[]): Promise<void> {
    await this.request("updateContext", content);
  }
}
