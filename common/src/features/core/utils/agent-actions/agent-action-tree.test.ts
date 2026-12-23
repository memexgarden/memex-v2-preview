import { describe, expect, it } from "vitest";
import { MEMEX_ACTION_CATALOG } from "./agent-action-catalog";
import { buildMemexMcpTools } from "./agent-action-mcp-tools";
import {
  getMemexActionSectionId,
  isMemexActionRun,
  listMemexActionSections,
  resolveMemexActionCall,
} from "./agent-action-tree";
import {
  MEMEX_ACTION_SECTIONS,
  MEMEX_ACTION_TREE_ENTRIES,
  MEMEX_COMMON_ACTION_IDS,
} from "./agent-action-tree-entries";

const VIEW = { actions: MEMEX_ACTION_CATALOG, surface: "mcp" as const };

describe("Memex action tree", () => {
  it("puts every action in a section and every section in use", () => {
    expect(listMemexActionSections(VIEW).map(({ path }) => path)).toEqual(
      Object.keys(MEMEX_ACTION_SECTIONS),
    );
    expect(
      new Set(
        MEMEX_ACTION_CATALOG.map(({ id }) => getMemexActionSectionId(id)),
      ),
    ).toEqual(new Set(Object.keys(MEMEX_ACTION_SECTIONS)));
  });

  it("offers through read only actions without an effect", () => {
    for (const action of MEMEX_ACTION_CATALOG) {
      expect([action.id, action.api.mcpToolName]).toEqual([
        action.id,
        action.effect === "read" ? "read" : "write",
      ]);
      expect(action.bindings.mcp ?? action.api.mcpToolName).toBe(
        action.api.mcpToolName,
      );
    }
  });

  it("documents the same fields as the schema of an action", () => {
    for (const { id, inputSchema } of MEMEX_ACTION_CATALOG) {
      if (!inputSchema) continue;
      for (const [field] of Object.entries(
        MEMEX_ACTION_TREE_ENTRIES[id].input,
      )) {
        const name = field.replace("?", "");
        expect(inputSchema, id).toHaveProperty(name);
        expect(inputSchema[name].isOptional(), `${id} ${field}`).toBe(
          field.endsWith("?"),
        );
      }
    }
  });

  it("names two or three common actions for each tool of an external client", () => {
    const tools = buildMemexMcpTools({
      ...VIEW,
      actions: MEMEX_ACTION_CATALOG.filter(
        ({ id }) => MEMEX_ACTION_TREE_ENTRIES[id].external,
      ),
    });
    for (const tool of tools) {
      const common = MEMEX_COMMON_ACTION_IDS.filter((id) =>
        tool.description.includes(`- ${id} {`),
      );
      expect(common).toHaveLength(3);
    }
  });

  it("tells a caller that sends input to a section which actions it has", () => {
    expect(() =>
      resolveMemexActionCall({ path: "tags", input: {} }, VIEW),
    ).toThrow(/"tags" is a section[^]*tags.create/);
    expect(() => resolveMemexActionCall({ input: {} }, VIEW)).toThrow(
      "input needs the path of an action",
    );
    expect(() =>
      resolveMemexActionCall({ path: "tags.search", input: [] }, VIEW),
    ).toThrow("input must be an object");
  });

  it("counts a call as a run only with input and through the right tool", () => {
    const search = MEMEX_ACTION_CATALOG.find(({ id }) => id === "tags.search")!;
    const path = search.id;
    expect(isMemexActionRun("read", { path, input: {} }, search)).toBe(true);
    expect(isMemexActionRun("read", { path }, search)).toBe(false);
    expect(isMemexActionRun("write", { path, input: {} }, search)).toBe(false);
  });
});
