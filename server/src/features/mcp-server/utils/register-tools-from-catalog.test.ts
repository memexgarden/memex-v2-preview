import { describe, expect, it, vi } from "vitest";
import {
  AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_META_KEY,
  AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION,
} from "@app/common/features/ai-runtime/sources";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { buildMcpToolDefinitions } from "./register-tools-from-catalog";

type ToolContext = Parameters<typeof buildMcpToolDefinitions>[0];

const SOURCE_OUTPUT = {
  found: true,
  jobId: " job-1 ",
  sources: [
    {
      contentEntityId: " content-1 ",
      title: "Title",
      url: "https://example.com/a",
      chunks: [
        { contentEntityId: " chunk-1 ", text: "t1", url: "https://e.com/1" },
        { contentEntityId: "chunk-2", text: "t2", url: "https://e.com/2" },
      ],
    },
  ],
  annotations: [
    {
      contentEntityId: "note-1",
      sourceContentEntityId: " content-1 ",
      text: "note",
    },
  ],
};

const SHARING_LINK = {
  sharedResourceId: "shared-1",
  contentId: "content-1",
  contentType: "web",
  accessMode: "public_link",
  publicToken: "token-1",
  title: "Title",
  description: null,
  createdAt: "2026-01-01T00:00:00.000Z",
};

function createHarness(context: Partial<ToolContext> = {}) {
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
    isFeatureEnabledForUser: vi.fn(async () => true),
  };
  const userDeps = {
    userId: "user-1",
    invokeRegisteredFunction,
    mcpRuntimeWorkflow: workflow,
  } as unknown as FunctionHandlerDeps;
  const tools = buildMcpToolDefinitions({
    userDeps,
    enforceScopes: false,
    authType: "apiKey",
    ...context,
  });
  const run = (name: string, args: Record<string, unknown>) => {
    const tool = tools.find((candidate) => candidate.name === name);
    if (!tool) {
      throw new Error(`No tool ${name}`);
    }
    return tool.execute(args);
  };
  return { tools, run, workflow, invokeRegisteredFunction, userDeps };
}

describe("MCP tool definitions", () => {
  it("lists the gateways in order and hides the write tool without a write scope", () => {
    expect(createHarness().tools.map((tool) => tool.name)).toEqual([
      "discover_actions",
      "read_action",
      "write_action",
    ]);
    expect(
      createHarness({
        enforceScopes: true,
        grantedScopes: ["api:read"],
      }).tools.map((tool) => tool.name),
    ).toEqual(["discover_actions", "read_action"]);
  });

  it("lists the enabled purposes and then the actions of one purpose", async () => {
    const { run, workflow } = createHarness();
    workflow.isFeatureEnabledForUser.mockResolvedValue(false);

    const purposes = (await run("discover_actions", {})).structuredContent
      .purposes as { purpose: string }[];
    expect(purposes.map(({ purpose }) => purpose)).toEqual([
      "search_library",
      "fetch_url",
      "modify_library",
      "buy_credits",
    ]);
    const { actions } = (
      await run("discover_actions", { purpose: "search_library" })
    ).structuredContent as { actions: { id: string; description: string }[] };
    expect(actions).toContainEqual(
      expect.objectContaining({
        id: "library.search",
        description: "Use if you have one specific query.",
      }),
    );
    await expect(
      run("discover_actions", { purpose: "sharing" }),
    ).rejects.toThrow("Memex purpose sharing is not available");
  });

  it("gives an agent run at most eight action cards with the agent approval mode", async () => {
    const { run } = createHarness({
      authType: "runtime",
      enforceScopes: true,
      grantedScopes: ["api:read", "api:write"],
    });

    const { actions } = (
      await run("discover_actions", {
        request: "delete tag view search library",
        maxActions: 50,
      })
    ).structuredContent as { actions: { id: string; approval: string }[] };

    expect(actions.length).toBe(8);
    expect(actions.every((action) => typeof action.approval === "string")).toBe(
      true,
    );
  });

  it("rejects an action without its scope, its purpose or its gateway", async () => {
    const readOnly = createHarness({
      enforceScopes: true,
      grantedScopes: ["api:read"],
    });
    await expect(
      readOnly.run("read_action", { actionId: "tags.create", input: {} }),
    ).rejects.toThrow("Connector token is missing required scope: api:write");

    const { run, workflow } = createHarness();
    await expect(
      run("read_action", { actionId: "library.get_entities", input: {} }),
    ).rejects.toThrow(
      "Action library.get_entities is not available through read_action",
    );
    await expect(
      run("read_action", { actionId: "tags.create", input: {} }),
    ).rejects.toThrow("it cannot run through read_action");
    expect(workflow.executeAction).not.toHaveBeenCalled();
  });

  it("does not let an agent run do an action that needs the user's approval", async () => {
    const { run, workflow, invokeRegisteredFunction } = createHarness({
      authType: "runtime",
    });

    await expect(
      run("write_action", { actionId: "tags.delete", input: {} }),
    ).rejects.toThrow("tags.delete needs the user's approval");
    expect(workflow.executeAction).not.toHaveBeenCalled();
    expect(invokeRegisteredFunction).not.toHaveBeenCalled();
  });
});

describe("MCP action execution", () => {
  it("runs a read action in the MCP workflow and labels the result as untrusted", async () => {
    const { run, workflow, userDeps } = createHarness();

    const response = await run("read_action", {
      actionId: "tags.search",
      input: { query: "a" },
    });

    expect(workflow.executeAction).toHaveBeenCalledWith(
      { actionId: "tags.search", input: { query: "a" } },
      userDeps,
    );
    expect(response.structuredContent).toEqual({
      untrustedContentNotice: expect.any(String),
      status: "completed",
      actionId: "tags.search",
      output: { ran: "tags.search" },
    });
    expect(JSON.parse(response.content[0].text)).toEqual(
      response.structuredContent,
    );
  });

  it.each([
    "tags.create",
    "tags.delete",
    "tags.ensure_in_folder",
    "tags.remove_from_contents",
    "tags.update",
  ])("runs %s as the user", async (actionId) => {
    const { run, workflow, invokeRegisteredFunction } = createHarness();

    await run("write_action", { actionId, input: { a: 1 } });

    expect(invokeRegisteredFunction).toHaveBeenCalledWith("execute-action", {
      actionId,
      input: { a: 1 },
    });
    expect(workflow.executeAction).not.toHaveBeenCalled();
  });

  it("summarizes a search and fails when the search is incomplete", async () => {
    const { run, workflow } = createHarness();
    workflow.searchContentApi.mockResolvedValueOnce({
      results: [],
      meta: { returnedCount: 3 },
    });

    const response = await run("read_action", {
      actionId: "library.search",
      input: { query: "q" },
    });
    expect(response.structuredContent.output).toEqual({
      results: [],
      meta: { returnedCount: 3 },
      activity: {
        status: "completed",
        summary: "Search complete: 3 items returned.",
      },
    });

    workflow.searchContentApi.mockResolvedValueOnce({
      results: [],
      error: "index offline",
      meta: { returnedCount: 0 },
    });
    await expect(
      run("read_action", { actionId: "library.search", input: {} }),
    ).rejects.toThrow("Search incomplete: index offline");
  });

  it("reports the verified tag of tags.ensure_on_contents", async () => {
    const { run, invokeRegisteredFunction } = createHarness();
    invokeRegisteredFunction.mockResolvedValueOnce({
      status: "completed",
      output: {
        status: "completed",
        tag: { name: "Reading" },
        contentIds: ["a", "b"],
      },
    });

    const response = await run("write_action", {
      actionId: "tags.ensure_on_contents",
      input: { contentIds: ["a", "b"], tagName: "Reading" },
    });

    expect(response.structuredContent.output).toMatchObject({
      activity: {
        summary: 'Tag "Reading" attached and verified for 2 content items.',
      },
    });
    invokeRegisteredFunction.mockResolvedValueOnce({
      status: "input_required",
    });
    await expect(
      run("write_action", { actionId: "tags.ensure_on_contents", input: {} }),
    ).rejects.toThrow("The tag was not attached");
  });

  it("changes the access of an existing sharing link only when it differs", async () => {
    const { run, invokeRegisteredFunction } = createHarness();
    invokeRegisteredFunction.mockImplementation(async (name) =>
      name === "ensure-shared-library-entry-link"
        ? SHARING_LINK
        : { accessMode: "public_link_contribute" },
    );

    await run("write_action", {
      actionId: "sharing.create_link",
      input: { contentId: "content-1", access: "view" },
    });
    expect(invokeRegisteredFunction.mock.calls).toEqual([
      [
        "ensure-shared-library-entry-link",
        { contentId: "content-1", accessMode: "public_link" },
      ],
    ]);

    const response = await run("write_action", {
      actionId: "sharing.create_link",
      input: { contentId: "content-1", access: "collaborate" },
    });
    expect(invokeRegisteredFunction).toHaveBeenLastCalledWith(
      "update-shared-library-entry-link-permission",
      { sharedResourceId: "shared-1", permission: "collaborate" },
    );
    expect(response.structuredContent.output).toMatchObject({
      access: "collaborate",
      shareUrl: expect.stringMatching(/^https:\/\/share\.example\//),
    });
  });

  it("lists the sharing links with the access filter", async () => {
    const { run, workflow, userDeps } = createHarness();

    const response = await run("read_action", {
      actionId: "sharing.list_links",
      input: { contentId: "content-1", access: "collaborate" },
    });

    expect(workflow.listSharedLibraryEntryLinks).toHaveBeenCalledWith(
      {
        contentId: "content-1",
        contentType: undefined,
        accessMode: "public_link_contribute",
      },
      userDeps,
    );
    expect(response.structuredContent.output).toMatchObject({
      links: [{ sharedResourceId: "shared-1", access: "view" }],
    });
  });

  it("fails when the runtime cannot invoke a function as the user", async () => {
    const { run, userDeps } = createHarness();
    userDeps.invokeRegisteredFunction = undefined;

    await expect(
      run("write_action", { actionId: "library.save_url", input: {} }),
    ).rejects.toThrow("Action execution is unavailable in this runtime");
    await expect(
      run("write_action", { actionId: "tags.create", input: {} }),
    ).rejects.toThrow("Action execution is unavailable in this runtime");
  });

  it("fails when an action needs more input", async () => {
    const { run, workflow } = createHarness();
    workflow.executeAction.mockResolvedValueOnce({
      status: "input_required",
      question: "Which tag?",
    });

    await expect(
      run("read_action", { actionId: "tags.search", input: {} }),
    ).rejects.toThrow("tags.search requires input: Which tag?");
  });
});

describe("MCP source results", () => {
  const read = (
    harness: ReturnType<typeof createHarness>,
    output: unknown,
    actionId = "library.get_saved_content_by_url",
  ) => {
    harness.workflow.executeAction.mockResolvedValueOnce({
      status: "completed",
      actionId,
      output,
    });
    return harness.run("read_action", { actionId, input: {} });
  };

  it("gives an external client the source summary without an envelope", async () => {
    const response = await read(createHarness(), SOURCE_OUTPUT);

    expect(response.content[0].text).toContain(
      "Fetched 1 source with 2 citable chunks and 1 annotation.",
    );
    expect(response.structuredContent).toEqual({
      untrustedContentNotice: expect.any(String),
      ...SOURCE_OUTPUT,
    });
    expect(response).not.toHaveProperty("_meta");
  });

  it("gives an agent run the source registration envelope with trimmed IDs", async () => {
    const response = await read(
      createHarness({
        authType: "runtime",
        sourceProtocolVersion: AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION,
      }),
      SOURCE_OUTPUT,
    );

    expect(response).toMatchObject({
      _meta: {
        [AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_META_KEY]: {
          version: AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION,
          sourceIds: ["chunk-1", "chunk-2", "note-1"],
          contentEntityIds: ["content-1"],
          contentProcessingRequestIds: ["job-1"],
        },
      },
    });
  });

  it("rejects an agent run without the source protocol", async () => {
    const harness = createHarness({ authType: "runtime" });

    await expect(read(harness, SOURCE_OUTPUT)).rejects.toThrow(
      "Runtime full-content fetch requires source protocol version",
    );
    expect(harness.workflow.executeAction).not.toHaveBeenCalled();
  });

  it("accepts an empty not-found result", async () => {
    const response = await read(createHarness(), {
      found: false,
      sources: [],
      annotations: [],
    });
    expect(response.content[0].text).toContain("Fetched 0 sources");
  });

  it.each([
    ["an invalid source result", null],
    ["an invalid not-found result", { ...SOURCE_OUTPUT, found: false }],
    ["no citable sources", { ...SOURCE_OUTPUT, sources: [] }],
    [
      "a malformed citable source",
      {
        ...SOURCE_OUTPUT,
        sources: [{ ...SOURCE_OUTPUT.sources[0], chunks: [] }],
      },
    ],
    [
      "a malformed citable chunk",
      {
        ...SOURCE_OUTPUT,
        sources: [
          { ...SOURCE_OUTPUT.sources[0], chunks: [{ contentEntityId: "x" }] },
        ],
      },
    ],
    [
      "a malformed source annotation",
      {
        ...SOURCE_OUTPUT,
        annotations: [
          { ...SOURCE_OUTPUT.annotations[0], sourceContentEntityId: "other" },
        ],
      },
    ],
  ])("rejects %s", async (message, output) => {
    await expect(read(createHarness(), output)).rejects.toThrow(
      `library.get_saved_content_by_url returned ${message}`,
    );
  });

  it("rejects an empty content-processing request ID", async () => {
    await expect(
      read(
        createHarness({
          sourceProtocolVersion:
            AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION,
        }),
        { ...SOURCE_OUTPUT, jobId: " " },
      ),
    ).rejects.toThrow("returned an invalid content-processing request ID");
  });
});
