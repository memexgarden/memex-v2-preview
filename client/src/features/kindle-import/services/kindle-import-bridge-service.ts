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
      ) => Promise<MemexExtensionCommandResponse>;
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

  async sendStartLoginCommand(input: {
    marketplaceDomain?: string;
    syncsPerDay: number;
  }): Promise<void> {
    const response = await this.deps.sendCommandBridgeMessage({
      type: MEMEX_EXTENSION_COMMANDS.kindleImportStartLogin,
      ...(input.marketplaceDomain
        ? { marketplaceDomain: input.marketplaceDomain }
        : {}),
      syncsPerDay: input.syncsPerDay,
    });
    if (response.status !== "success") {
      throw new Error(
        response.message ?? "Kindle login flow could not be started",
      );
    }
  }

  async sendForceSyncCommand(input?: {
    marketplaceDomain?: string;
  }): Promise<void> {
    const response = await this.deps.sendCommandBridgeMessage({
      type: MEMEX_EXTENSION_COMMANDS.kindleImportForceSync,
      ...(input?.marketplaceDomain
        ? { marketplaceDomain: input.marketplaceDomain }
        : {}),
    });
    if (response.status !== "success") {
      throw new Error(response.message ?? "Kindle sync could not be started");
    }
  }
}
