import { Effect } from "effect";
import {
  MEMEX_EXTENSION_COMMANDS,
  type MemexExtensionCommand,
  type MemexExtensionCommandResponse,
} from "@app/common/features/web-extension-api/utils/command-bridge-protocol";
import type { SubstackImportInput } from "../logic/types";
import type { SubstackImportBridgeServiceInterface } from "./types";

const MOCK_EXTENSION_RUNTIME_ID = "memex-mock-extension-id";

export class SubstackImportBridgeService implements SubstackImportBridgeServiceInterface {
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

  sendStartImportCommand(
    input: SubstackImportInput,
  ): Effect.Effect<void, Error> {
    return Effect.gen({ self: this }, function* () {
      const response = yield* this.deps.sendCommandBridgeMessage({
        type: MEMEX_EXTENSION_COMMANDS.substackImportStart,
        ...input,
      });
      if (response.status !== "success") {
        return yield* Effect.fail(
          new Error(response.message ?? "Substack import could not be started"),
        );
      }
    });
  }
}
