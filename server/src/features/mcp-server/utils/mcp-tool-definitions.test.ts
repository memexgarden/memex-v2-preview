import { describe, expect, it } from "vitest";
import { createHarness } from "./mcp-tools-test-harness";

const READ_ONLY = { enforceScopes: true, grantedScopes: ["api:read"] };

/** Every action that Memex offers to clients other than its own agent. */
const EXTERNAL_ACTIONS = [
  "billing.checkout",
  "library.get_content",
  "library.get_html",
  "library.get_pdf_document",
  "library.get_saved_content_by_url",
  "library.get_transcript",
  "library.inspect_contents",
  "library.list_content_tags",
  "library.multi_search",
  "library.save_entity",
  "library.save_url",
  "library.search",
  "library.search_pdf",
  "notes.create",
  "notes.list_for_content",
  "sharing.create_link",
  "sharing.delete_visited_link",
  "sharing.join_view",
  "sharing.list_links",
  "sharing.share_view",
  "sharing.unshare_view",
  "sharing.update_visited_link",
  "tags.create",
  "tags.delete",
  "tags.ensure_in_folder",
  "tags.ensure_on_contents",
  "tags.remove_from_contents",
  "tags.search",
  "tags.update",
  "views.create",
  "views.delete",
  "views.enqueue_auto_tag_backfill",
  "views.get",
  "views.list",
  "views.update",
  "x.credentials.prepare",
  "x.credentials.save",
  "x.credentials.status",
];

const SECTIONS_WITHOUT_SHARING = [
  "library",
  "notes",
  "tags",
  "views",
  "billing",
  "x.credentials",
];

async function listPaths(
  run: Awaited<ReturnType<typeof createHarness>>["run"],
): Promise<string[]> {
  const { sections } = (await run("read", {})).structuredContent as {
    sections: { path: string }[];
  };
  const lists = await Promise.all(
    sections.map(
      async ({ path }) =>
        (await run("read", { path })).structuredContent as {
          actions: { path: string }[];
        },
    ),
  );
  return lists.flatMap(({ actions }) => actions.map((action) => action.path));
}

describe("MCP tool definitions", () => {
  it("offers read and write, and only read without a write scope", async () => {
    const { tools } = await createHarness();
    expect(tools.map(({ name, annotations }) => [name, annotations])).toEqual([
      ["read", { readOnlyHint: true, destructiveHint: false }],
      ["write", { readOnlyHint: false, destructiveHint: true }],
    ]);
    expect(tools[0].description).toContain("- library.search {");
    expect(tools[1].description).toContain("- library.save_url {");

    const readOnly = await createHarness(READ_ONLY);
    expect(readOnly.tools.map(({ name }) => name)).toEqual(["read"]);
  });

  it("lists exactly the external actions, for each kind of client", async () => {
    for (const authType of ["apiKey", "oauth", "session"] as const) {
      const { run } = await createHarness({ authType });
      expect((await listPaths(run)).sort()).toEqual(EXTERNAL_ACTIONS);
    }
  });

  it("hides sharing in lists, descriptions and runs without its feature flag", async () => {
    const { run, tools, workflow, invokeRegisteredFunction } =
      await createHarness({}, false);

    const { sections } = (await run("read", {})).structuredContent as {
      sections: { path: string }[];
    };
    expect(sections.map(({ path }) => path)).toEqual(SECTIONS_WITHOUT_SHARING);
    expect(tools.map(({ description }) => description).join()).not.toContain(
      "- sharing",
    );
    await expect(run("read", { path: "sharing" })).rejects.toThrow(
      'No Memex section or action "sharing" is available',
    );
    for (const path of EXTERNAL_ACTIONS.filter((id) =>
      id.startsWith("sharing."),
    )) {
      await expect(run("write", { path, input: {} })).rejects.toThrow(
        `No Memex section or action "${path}" is available`,
      );
    }
    expect(workflow.listSharedLibraryEntryLinks).not.toHaveBeenCalled();
    expect(invokeRegisteredFunction).not.toHaveBeenCalled();
  });

  it("hides sharing from a client without a user", async () => {
    const harness = await createHarness();
    const { run } = await createHarness({
      userDeps: { ...harness.userDeps, userId: undefined } as never,
    });
    expect((await listPaths(run)).join()).not.toContain("sharing.");
  });

  it("shows and runs the internal actions only for an agent run", async () => {
    const internal = [
      "library.get_entities",
      "settings.update",
      "profile.get",
      "account.create_api_key",
      "agent.threads.delete",
    ];
    const { run, workflow, invokeRegisteredFunction } = await createHarness();
    for (const path of internal) {
      for (const args of [{ path }, { path, input: {} }]) {
        await expect(run("read", args)).rejects.toThrow("is available");
        await expect(run("write", args)).rejects.toThrow("is available");
      }
    }
    expect(workflow.executeAction).not.toHaveBeenCalled();
    expect(invokeRegisteredFunction).not.toHaveBeenCalled();

    const agent = await createHarness({ authType: "runtime" }, false);
    expect(await listPaths(agent.run)).toEqual(
      expect.arrayContaining(["library.get_entities", "sharing.list_links"]),
    );
    expect(agent.workflow.isFeatureEnabledForUser).not.toHaveBeenCalled();
  });

  it("returns the details of an action without running it", async () => {
    const { run, invokeRegisteredFunction } = await createHarness();

    const details = (await run("read", { path: " tags.create " }))
      .structuredContent;

    expect(details).toMatchObject({
      path: "tags.create",
      tool: "write",
      input: "{ name: string }",
      run: expect.stringContaining("Call write with this path"),
    });
    expect(invokeRegisteredFunction).not.toHaveBeenCalled();
  });

  it("rejects an action without its scope or through the wrong tool", async () => {
    const readOnly = await createHarness(READ_ONLY);
    await expect(
      readOnly.run("read", { path: "tags.create", input: { name: "a" } }),
    ).rejects.toThrow("Connector token is missing required scope: api:write");
    expect(await listPaths(readOnly.run)).not.toContain("tags.create");

    const { run, workflow, invokeRegisteredFunction } = await createHarness();
    await expect(
      run("read", { path: "tags.create", input: { name: "a" } }),
    ).rejects.toThrow(
      "tags.create runs through the write tool, not read. Call write with the same path and input.",
    );
    await expect(
      run("write", { path: "tags.search", input: {} }),
    ).rejects.toThrow("tags.search runs through the read tool, not write.");
    expect(workflow.executeAction).not.toHaveBeenCalled();
    expect(invokeRegisteredFunction).not.toHaveBeenCalled();
  });

  it("answers wrong input with the details of the action", async () => {
    const { run, workflow, invokeRegisteredFunction } = await createHarness();

    await expect(
      run("write", { path: "tags.create", input: { title: "a" } }),
    ).rejects.toThrow(
      /Wrong input for tags.create: name is required[^]*Details of tags.create:[^]*"input":"\{ name: string \}"/,
    );
    await expect(
      run("read", { path: "library.multi_search", input: { queries: [] } }),
    ).rejects.toThrow("Details of library.multi_search:");
    expect(workflow.executeAction).not.toHaveBeenCalled();
    expect(invokeRegisteredFunction).not.toHaveBeenCalled();
  });

  it("adds the details to an input error of the action, but not to another failure", async () => {
    const { run, workflow } = await createHarness();
    workflow.executeAction.mockRejectedValueOnce(
      Object.assign(new Error("limit is too high"), { httpStatus: 400 }),
    );
    await expect(
      run("read", { path: "tags.search", input: { limit: 9999 } }),
    ).rejects.toThrow(/limit is too high[^]*Details of tags.search:/);

    workflow.executeAction.mockRejectedValueOnce(new Error("offline"));
    await expect(
      run("read", { path: "tags.search", input: {} }),
    ).rejects.toThrow(/^offline$/);
  });

  it("does not let an agent run do an action that needs the user's approval", async () => {
    const { run, workflow, invokeRegisteredFunction } = await createHarness({
      authType: "runtime",
    });

    await expect(
      run("write", { path: "tags.delete", input: { tagId: "tag-1" } }),
    ).rejects.toThrow("tags.delete needs the user's approval");
    expect(workflow.executeAction).not.toHaveBeenCalled();
    expect(invokeRegisteredFunction).not.toHaveBeenCalled();
  });
});
