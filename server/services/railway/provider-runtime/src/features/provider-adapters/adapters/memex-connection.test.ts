import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ProviderLaunchContext } from "../types";
import { ClaudeCodeAdapter } from "./claude-code-adapter";
import { GrokAcpAdapter } from "./grok-acp-adapter";
import { MuseSessionAdapter } from "./muse-session-adapter";

type Frame = Record<string, unknown>;

/** Real provider output. The file names the versions and how they ran. */
const capture = JSON.parse(
  readFileSync(
    new URL("./__fixtures__/memex-connection-capture.json", import.meta.url),
    "utf8",
  ),
) as {
  claude: { startup: Frame; connected: Frame };
  grok: {
    startup: Frame;
    connected: Frame;
    lostCall: Frame[];
    toolError: Frame[];
    permission: Frame;
  };
  muse: { startup: Frame };
};

const adapters = {
  claude: new ClaudeCodeAdapter("claude"),
  grok: new GrokAcpAdapter("grok"),
  muse: new MuseSessionAdapter("muse"),
};

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "memex-connection-"));
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

function createSession(
  provider: keyof typeof adapters,
  serverId: string = "memex",
) {
  return adapters[provider].createSession({
    connection: { provider, authMode: "subscription" },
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
        metadata: {},
        mcpPolicy: {
          servers: [
            {
              id: serverId,
              name: "Memex",
              enabled: true,
              transport: "http",
              url: "http://127.0.0.1:1/mcp",
            },
          ],
        },
        resultContract: { type: "text" },
      },
    },
  } as unknown as ProviderLaunchContext);
}

describe("a Memex server that does not start", () => {
  it.each([
    ["claude", "could not connect to the MCP server memex"],
    ["grok", "MCP server 'memex' handshake failed"],
    ["muse", "Required MCP server `memex` failed during startup"],
  ] as const)("ends the %s run as an MCP failure", (provider, message) => {
    const result = createSession(provider).handleFrame(
      capture[provider].startup,
    );

    expect(result).toMatchObject({
      terminalStatus: "failed",
      events: [
        {
          type: "error",
          error: {
            code: "mcp_failed",
            message: expect.stringContaining(message),
            retryable: false,
          },
        },
      ],
    });
  });

  it.each(["claude", "grok"] as const)(
    "lets the %s run go on when the server starts",
    (provider) => {
      const result = createSession(provider).handleFrame(
        capture[provider].connected,
      );

      expect(result.events).toEqual([]);
      expect(result.terminalStatus).toBeUndefined();
    },
  );

  it.each(["claude", "grok"] as const)(
    "lets the %s run go on when the server is not one of the run",
    (provider) => {
      const result = createSession(provider, "another").handleFrame(
        capture[provider].startup,
      );

      expect(result.events).toEqual([]);
      expect(result.terminalStatus).toBeUndefined();
    },
  );
});

describe("Grok calls of the Memex tools", () => {
  it.each([
    ["a lost connection", capture.grok.lostCall, "Transport closed"],
    ["an error of the tool", capture.grok.toolError, "Item not found"],
  ])("marks %s as a failure of an MCP tool", (_case, frames, message) => {
    const session = createSession("grok");
    const events = frames.flatMap((frame) => session.handleFrame(frame).events);

    expect(events).toMatchObject([
      { type: "tool_call_started" },
      {
        type: "tool_call_completed",
        result: { status: "failed", error: { code: "mcp_failed", message } },
      },
    ]);
  });

  it("answers an approval with an option that Grok offered", () => {
    const session = createSession("grok");
    const [event] = session.handleFrame(capture.grok.permission).events;
    if (event?.type !== "approval_requested")
      throw new Error("Grok did not ask for approval");
    const answer = (decision: "approved" | "rejected") =>
      session.encodeApproval({
        approvalId: event.approval.id,
        decision,
        decidedByUserId: "user-1",
        decidedAt: "2026-12-25T00:00:00.000Z",
      });

    expect(answer("approved")).toMatchObject({
      id: capture.grok.permission.id,
      result: { outcome: { outcome: "selected", optionId: "allow-once" } },
    });
    expect(answer("rejected")).toMatchObject({
      result: { outcome: { outcome: "cancelled" } },
    });
  });
});
