/**
 * Prerequisite state built through the same storage calls the app makes as
 * the signed-in user (RLS applies). Used when the call is not the action
 * under test.
 */
import { PageInteractionsStorage } from "@app/common/features/page-interactions/storage/page-interactions-storage";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { runBoundaryEffect } from "../utils/boundary-effect";
import type { TestUser } from "./api";

function storageDeps(user: TestUser): { storage: CommonDataClient } {
  // The test client is the same supabase-js client type the app passes.
  return { storage: user.client as unknown as CommonDataClient };
}

/**
 * Generates the user's MCP / public API key the way the settings background
 * module does (`generateMcpApiKey`): a UUID written into the user's own
 * `mcpServer` settings with `setUserSettings`.
 */
export async function generateTestApiKey(user: TestUser): Promise<string> {
  const users = new UsersStorage(storageDeps(user));
  const stored = await users.getUserSettingsForSettingsRoute(user.id);
  const settings = structuredClone(stored ?? SETTINGS_CONFIG);
  const apiKey = generateUUID();
  settings.mcpServer.config = { ...settings.mcpServer.config, apiKey };
  await runBoundaryEffect(
    users.setUserSettings(user.id, settings, {
      preserveSensitiveSettings: true,
    }),
  );
  return apiKey;
}

/**
 * Creates an ordinary tag the way the tag picker does
 * (`PageInteractionsStorage.createTagEntity`).
 */
export async function createTestTag(
  user: TestUser,
  name: string,
): Promise<string> {
  const pageInteractions = new PageInteractionsStorage(storageDeps(user));
  const { id } = await pageInteractions.createTagEntity(
    { id: generateUUID(), name } as Parameters<
      PageInteractionsStorage["createTagEntity"]
    >[0],
    user.id,
  );
  return id;
}
