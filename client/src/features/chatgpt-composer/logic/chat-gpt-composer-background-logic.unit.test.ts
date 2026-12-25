// @vitest-environment jsdom
import { expect, it, onTestFinished, vi } from "vitest";
import { McpAppComposerService } from "../services/mcp-app-composer-service";
import type { ComposerAttachment, ComposerReference } from "../types";
import { ChatGptComposerBackgroundLogic } from "./chat-gpt-composer-background-logic";

const connection = { parentOrigin: "https://chat.example", nonce: "nonce" };

interface HostRequest {
  id: string;
  method: "getContext" | "updateContext";
  content?: ComposerAttachment[];
}

/** The real Logic and message service. The chat host around the page is a double. */
async function setup() {
  const requests: HostRequest[] = [];
  const host = { content: [] as ComposerAttachment[], isSilent: false };
  const answer = (request: HostRequest, data: object) =>
    window.dispatchEvent(
      new MessageEvent("message", {
        source: window.parent,
        origin: connection.parentOrigin,
        data: {
          type: "MEMEX_MCP_COMPOSER_RESPONSE",
          nonce: connection.nonce,
          id: request.id,
          ...data,
        },
      }),
    );
  vi.spyOn(window.parent, "postMessage").mockImplementation(((
    request: HostRequest,
  ) => {
    requests.push(request);
    if (host.isSilent) return;
    queueMicrotask(() => {
      if (request.content) host.content = request.content;
      answer(request, {
        result: { available: true, content: [...host.content] },
      });
    });
  }) as never);
  const listeners = new Set<unknown>();
  const add = window.addEventListener.bind(window);
  const remove = window.removeEventListener.bind(window);
  vi.spyOn(window, "addEventListener").mockImplementation(((
    type: string,
    listener: EventListener,
  ) => {
    if (type === "message") listeners.add(listener);
    add(type, listener);
  }) as never);
  vi.spyOn(window, "removeEventListener").mockImplementation(((
    type: string,
    listener: EventListener,
  ) => {
    listeners.delete(listener);
    remove(type, listener);
  }) as never);
  const logic = new ChatGptComposerBackgroundLogic({
    composerService: new McpAppComposerService({ connection }),
  });
  await logic.initialize();
  onTestFinished(async () => {
    await logic.cleanup();
    vi.restoreAllMocks();
  });
  return { logic, host, requests, answer, listeners };
}

const reference = (id: string): ComposerReference => ({
  kind: "search",
  id,
  title: id,
  sourceUrl: "https://memex.garden/dashboard",
  text: `Results of ${id}`,
});

it("keeps both references that are added at the same time", async () => {
  const { logic, host, listeners } = await setup();

  await Promise.all([
    logic.addReference(reference("first")),
    logic.addReference(reference("second")),
  ]);

  expect(host.content.map(({ _meta }) => _meta["memex/contentId"])).toEqual([
    "first",
    "second",
  ]);
  expect(listeners.size).toBe(0);
});

it("adds the next reference after the host refuses one", async () => {
  const { logic, host, requests, answer } = await setup();
  host.isSilent = true;
  const refused = expect(
    logic.addReference(reference("first")),
  ).rejects.toThrow("The chat is full");
  const added = logic.addReference(reference("second"));
  await expect.poll(() => requests).toHaveLength(1);
  host.isSilent = false;
  answer(requests[0], { error: "The chat is full" });

  await refused;
  await added;
  expect(host.content).toHaveLength(1);
});

it("stops to wait for a silent host when the module closes", async () => {
  const { logic, host, listeners } = await setup();
  host.isSilent = true;
  const asked = logic.isAvailable();
  asked.catch(() => undefined);
  await expect.poll(() => listeners.size).toBe(1);

  await logic.cleanup();

  await expect.poll(() => listeners.size).toBe(0);
  await expect(asked).rejects.toThrow();
});
