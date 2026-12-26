import { Effect } from "effect";
import {
  MEMEX_EXTENSION_COMMANDS,
  type MemexExtensionCommand,
  type MemexExtensionCommandResponse,
} from "@app/common/features/web-extension-api/utils/command-bridge-protocol";
import type { KindleImportBridgeServiceInterface } from "./types";

const MOCK_EXTENSION_RUNTIME_ID = "memex-mock-extension-id";

export class KindleImportBridgeService implements KindleImportBridgeServiceInterface {
  constructor(
    private readonly deps: {
      hasRuntimeId: (options: { excludedIds: string[] }) => boolean;
      sendCommandBridgeMessage: (
        command: MemexExtensionCommand,
      ) => Effect.Effect<MemexExtensionCommandResponse, Error>;
    },
  ) {}

  /**
   * True inside the extension (its pages and content scripts), where the
   * background modules are reachable directly.
   */
  canUseDirectExtensionRuntime(): boolean {
    return this.deps.hasRuntimeId({
      excludedIds: [MOCK_EXTENSION_RUNTIME_ID],
    });
  }

  sendStartLoginCommand(input: {
    marketplaceDomain?: string;
    syncsPerDay: number;
  }): Effect.Effect<void, Error> {
    return Effect.gen({ self: this }, function* () {
      const response = yield* this.deps.sendCommandBridgeMessage({
        type: MEMEX_EXTENSION_COMMANDS.kindleImportStartLogin,
        ...(input.marketplaceDomain
          ? { marketplaceDomain: input.marketplaceDomain }
          : {}),
        syncsPerDay: input.syncsPerDay,
      });
      if (response.status !== "success") {
        return yield* Effect.fail(
          new Error(
            response.message ?? "Kindle login flow could not be started",
          ),
        );
      }
    });
  }

  sendForceSyncCommand(input?: {
    marketplaceDomain?: string;
  }): Effect.Effect<string | undefined, Error> {
    return Effect.gen({ self: this }, function* () {
      const response = yield* this.deps.sendCommandBridgeMessage({
        type: MEMEX_EXTENSION_COMMANDS.kindleImportForceSync,
        ...(input?.marketplaceDomain
          ? { marketplaceDomain: input.marketplaceDomain }
          : {}),
      });
      if (response.status !== "success") {
        return yield* Effect.fail(
          new Error(response.message ?? "Kindle sync could not be started"),
        );
      }
      return response.message;
    });
  }
}
