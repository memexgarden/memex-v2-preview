import { Effect } from "effect";
import { vi } from "vitest";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { buildMcpToolDefinitions } from "./register-tools-from-catalog";

type ToolContext = Parameters<typeof buildMcpToolDefinitions>[0];

export const SHARING_LINK = {
  sharedResourceId: "shared-1",
  contentId: "content-1",
  contentType: "web",
  accessMode: "public_link",
  publicToken: "token-1",
  title: "Title",
  description: null,
  createdAt: "2026-01-01T00:00:00.000Z",
};

export async function createHarness(
  context: Partial<ToolContext> = {},
  sharingEnabled = true,
) {
  const invokeRegisteredFunction = vi.fn(
    async (
      _name: string,
      _input: Record<string, unknown>,
    ): Promise<unknown> => ({
      status: "completed",
      output: { done: true },
    }),
  );
  const workflow = {
    shareLinkOrigin: "https://share.example",
    executeAction: vi.fn(async (request: { actionId: string }) => ({
      status: "completed",
      actionId: request.actionId,
      output: { ran: request.actionId } as unknown,
    })) as ReturnType<typeof vi.fn>,
    searchContentApi: vi.fn() as ReturnType<typeof vi.fn>,
    listSharedLibraryEntryLinks: vi.fn(async () => ({
      links: [SHARING_LINK],
    })) as ReturnType<typeof vi.fn>,
    isFeatureEnabledForUser: vi.fn(async () => sharingEnabled),
  };
  const userDeps = {
    userId: "user-1",
    invokeRegisteredFunction,
    mcpRuntimeWorkflow: workflow,
  } as unknown as FunctionHandlerDeps;
  const tools = await Effect.runPromise(
    buildMcpToolDefinitions({
      userDeps,
      enforceScopes: false,
      authType: "apiKey",
      ...context,
    }),
  );
  const run = (name: string, args: Record<string, unknown>) => {
    const tool = tools.find((candidate) => candidate.name === name);
    if (!tool) {
      throw new Error(`No tool ${name}`);
    }
    return tool.execute(args);
  };
  return { tools, run, workflow, invokeRegisteredFunction, userDeps };
}
