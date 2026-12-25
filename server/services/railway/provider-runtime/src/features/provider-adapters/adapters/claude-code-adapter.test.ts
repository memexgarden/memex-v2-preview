import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ProviderLaunchContext } from "../types";
import { ClaudeCodeAdapter } from "./claude-code-adapter";

type Frame = Record<string, unknown>;

/** Real Claude Code output. The file names the version and how it ran. */
const capture = JSON.parse(
  readFileSync(
    new URL("./__fixtures__/claude-memex-tools-capture.json", import.meta.url),
    "utf8",
  ),
) as { refusedRead: Frame[]; read: Frame[]; write: Frame[] };

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "claude-adapter-"));
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

function createSession(
  options: { serverIds?: string[]; webSearch?: boolean } = {},
) {
  const { serverIds = ["memex"], webSearch = false } = options;
  return new ClaudeCodeAdapter("claude").createSession({
    connection: { provider: "claude", authMode: "subscription" },
    credential: "",
    nativeHome: join(directory, "home"),
    workspace: directory,
    session: {},
    execution: {
      id: "execution-1",
      request: {
        input: { type: "text", text: "the question" },
        instructionProfile: { instructions: "" },
        sourcePackets: [],
        toolPolicy: {},
        metadata: { webSearch },
        mcpPolicy: {
          servers: serverIds.map((id) => ({
            id,
            name: id,
            enabled: true,
            transport: "http",
            url: "http://127.0.0.1:1/mcp",
          })),
        },
        resultContract: { type: "text" },
      },
    },
  } as unknown as ProviderLaunchContext);
}

/** The values after each use of an option. */
const valuesOf = (args: string[], option: string) =>
  args.flatMap((arg, index) => (arg === option ? [args[index + 1]] : []));

describe("the tools that Claude can use", () => {
  it.each([
    {
      name: "the Memex tools",
      serverIds: ["memex"],
      webSearch: false,
      tools: "",
      allowed: ["mcp__memex__read,mcp__memex__write"],
    },
    {
      name: "the Memex tools and web search",
      serverIds: ["memex"],
      webSearch: true,
      tools: "WebSearch",
      allowed: ["WebSearch,mcp__memex__read,mcp__memex__write"],
    },
    {
      name: "web search only",
      serverIds: [],
      webSearch: true,
      tools: "WebSearch",
      allowed: ["WebSearch"],
    },
    {
      name: "no tools",
      serverIds: [],
      webSearch: false,
      tools: "",
      allowed: [],
    },
    {
      name: "only the Memex tools when another server is attached too",
      serverIds: ["another", "memex"],
      webSearch: false,
      tools: "",
      allowed: ["mcp__memex__read,mcp__memex__write"],
    },
    {
      name: "no tools of another server",
      serverIds: ["another"],
      webSearch: false,
      tools: "",
      allowed: [],
    },
  ])("are $name", ({ serverIds, webSearch, tools, allowed }) => {
    const { args } = createSession({ serverIds, webSearch }).launchSpec;

    expect(valuesOf(args, "--allowedTools")).toEqual(allowed);
    expect(valuesOf(args, "--tools")).toEqual([tools]);
    expect(valuesOf(args, "--permission-mode")).toEqual(["default"]);
  });
});

describe("a call of a Memex tool", () => {
  it.each([
    {
      name: "a refused read",
      frames: capture.refusedRead,
      tool: "mcp__memex__read",
      result: {
        status: "failed",
        output: expect.stringContaining("requested permissions"),
      },
    },
    {
      name: "a read",
      frames: capture.read,
      tool: "mcp__memex__read",
      result: { status: "completed", output: [{ type: "text", text: "ok" }] },
    },
    {
      name: "a write",
      frames: capture.write,
      tool: "mcp__memex__write",
      result: { status: "completed", output: [{ type: "text", text: "ok" }] },
    },
  ])("reports $name", ({ frames, tool, result }) => {
    const session = createSession();

    expect(
      frames.flatMap((frame) => session.handleFrame(frame).events),
    ).toMatchObject([
      { type: "tool_call_started", toolCall: { id: "toolu_1", name: tool } },
      {
        type: "tool_call_completed",
        result: { toolCallId: "toolu_1", ...result },
      },
    ]);
  });
});
