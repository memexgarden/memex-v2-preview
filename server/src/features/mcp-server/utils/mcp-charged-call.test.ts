import { describe, expect, it } from "vitest";
import { getChargedMcpToolCall } from "./mcp-charged-call";

const call = (name: string, args?: Record<string, unknown>) => ({
  jsonrpc: "2.0",
  id: 1,
  method: "tools/call",
  params: { name, arguments: args },
});

describe("getChargedMcpToolCall", () => {
  it("charges a call that runs an action, with the scope of the action", () => {
    expect(
      getChargedMcpToolCall(call("read", { path: "tags.search", input: {} })),
    ).toEqual({ toolName: "read", requiredScope: "api:read" });
    expect(
      getChargedMcpToolCall(
        call("write", { path: " tags.create ", input: {} }),
      ),
    ).toEqual({ toolName: "write", requiredScope: "api:write" });
    // An app tool ignores the path, so the path cannot make it free.
    for (const args of [undefined, { path: "billing.checkout" }]) {
      expect(
        getChargedMcpToolCall(call("search_memex_mentions", args)),
      ).toEqual({
        toolName: "search_memex_mentions",
        requiredScope: "api:read",
      });
    }
  });

  it.each([
    ["the sections", call("read")],
    ["a section", call("read", { path: "tags" })],
    ["the details of an action", call("read", { path: "tags.search" })],
    ["the wrong tool", call("read", { path: "tags.create", input: {} })],
    ["an unknown path", call("read", { path: "tags.none", input: {} })],
    [
      "a checkout",
      call("write", { path: "billing.checkout", input: { planId: "a" } }),
    ],
    ["the tool list", { jsonrpc: "2.0", id: 1, method: "tools/list" }],
    ["an empty body", null],
  ])("does not charge %s", (_name, body) => {
    expect(getChargedMcpToolCall(body)).toBeUndefined();
  });

  it("charges a batch that lists before it runs an action", () => {
    expect(
      getChargedMcpToolCall([
        call("read"),
        call("write", { path: "billing.checkout", input: {} }),
        call("read", { path: "tags.search", input: {} }),
      ]),
    ).toEqual({ toolName: "read", requiredScope: "api:read" });
  });
});
