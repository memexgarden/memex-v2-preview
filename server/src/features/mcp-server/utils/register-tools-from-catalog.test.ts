import { describe, expect, it } from "vitest";
import {
  AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_META_KEY,
  AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION,
} from "@app/common/features/ai-runtime/types";
import { createHarness, SHARING_LINK } from "./mcp-tools-test-harness";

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

describe("MCP action execution", () => {
  it("runs a read action in the MCP workflow and labels the result as untrusted", async () => {
    const { run, workflow, userDeps } = await createHarness();

    const response = await run("read", {
      path: "tags.search",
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
    ["tags.create", { name: "Reading" }],
    ["tags.delete", { tagId: "tag-1" }],
    ["tags.ensure_in_folder", { tagName: "Reading", folderName: "Topics" }],
    ["tags.remove_from_contents", { contentIds: ["a"], tagId: "tag-1" }],
    ["tags.update", { tagId: "tag-1", name: "Reading" }],
    ["x.credentials.prepare", {}],
  ])("runs %s as the user", async (actionId, input) => {
    const { run, workflow, invokeRegisteredFunction } = await createHarness();

    await run("write", { path: actionId, input });

    expect(invokeRegisteredFunction).toHaveBeenCalledWith("execute-action", {
      actionId,
      input,
    });
    expect(workflow.executeAction).not.toHaveBeenCalled();
  });

  it("summarizes a search and fails when the search is incomplete", async () => {
    const { run, workflow } = await createHarness();
    workflow.searchContentApi.mockResolvedValueOnce({
      results: [],
      meta: { returnedCount: 3 },
    });

    const response = await run("read", {
      path: "library.search",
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
      run("read", { path: "library.search", input: {} }),
    ).rejects.toThrow("Search incomplete: index offline");
  });

  it("reports the verified tag of tags.ensure_on_contents", async () => {
    const { run, invokeRegisteredFunction } = await createHarness();
    invokeRegisteredFunction.mockResolvedValueOnce({
      status: "completed",
      output: {
        status: "completed",
        tag: { name: "Reading" },
        contentIds: ["a", "b"],
      },
    });

    const response = await run("write", {
      path: "tags.ensure_on_contents",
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
      run("write", {
        path: "tags.ensure_on_contents",
        input: { contentIds: ["a"], tagName: "Reading" },
      }),
    ).rejects.toThrow("The tag was not attached");
  });

  it("changes the access of an existing sharing link only when it differs", async () => {
    const { run, invokeRegisteredFunction } = await createHarness();
    invokeRegisteredFunction.mockImplementation(async (name) =>
      name === "ensure-shared-library-entry-link"
        ? SHARING_LINK
        : { accessMode: "public_link_contribute" },
    );

    await run("write", {
      path: "sharing.create_link",
      input: { contentId: "content-1", access: "view" },
    });
    expect(invokeRegisteredFunction.mock.calls).toEqual([
      [
        "ensure-shared-library-entry-link",
        { contentId: "content-1", accessMode: "public_link" },
      ],
    ]);

    const response = await run("write", {
      path: "sharing.create_link",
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
    const { run, workflow, userDeps } = await createHarness();

    const response = await run("read", {
      path: "sharing.list_links",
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
    const { run, userDeps } = await createHarness();
    userDeps.invokeRegisteredFunction = undefined;

    await expect(
      run("write", {
        path: "library.save_url",
        input: { url: "https://example.com/a" },
      }),
    ).rejects.toThrow("Action execution is unavailable in this runtime");
    await expect(
      run("write", { path: "tags.create", input: { name: "Reading" } }),
    ).rejects.toThrow("Action execution is unavailable in this runtime");
  });

  it("fails when an action needs more input", async () => {
    const { run, workflow } = await createHarness();
    workflow.executeAction.mockResolvedValueOnce({
      status: "input_required",
      question: "Which tag?",
    });

    await expect(
      run("read", { path: "tags.search", input: {} }),
    ).rejects.toThrow("tags.search requires input: Which tag?");
  });
});

describe("MCP source results", () => {
  const read = (
    harness: Awaited<ReturnType<typeof createHarness>>,
    output: unknown,
    actionId = "library.get_saved_content_by_url",
  ) => {
    harness.workflow.executeAction.mockResolvedValueOnce({
      status: "completed",
      actionId,
      output,
    });
    return harness.run("read", {
      path: actionId,
      input: { url: "https://example.com/a" },
    });
  };

  it("gives an external client the source summary without an envelope", async () => {
    const response = await read(await createHarness(), SOURCE_OUTPUT);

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
      await createHarness({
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
    const harness = await createHarness({ authType: "runtime" });

    await expect(read(harness, SOURCE_OUTPUT)).rejects.toThrow(
      "Runtime full-content fetch requires source protocol version",
    );
    expect(harness.workflow.executeAction).not.toHaveBeenCalled();
  });

  it("accepts an empty not-found result", async () => {
    const response = await read(await createHarness(), {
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
    await expect(read(await createHarness(), output)).rejects.toThrow(
      `library.get_saved_content_by_url returned ${message}`,
    );
  });

  it("rejects an empty content-processing request ID", async () => {
    await expect(
      read(
        await createHarness({
          sourceProtocolVersion:
            AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION,
        }),
        { ...SOURCE_OUTPUT, jobId: " " },
      ),
    ).rejects.toThrow("returned an invalid content-processing request ID");
  });
});
