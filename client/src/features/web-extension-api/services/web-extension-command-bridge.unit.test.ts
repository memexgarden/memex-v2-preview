// @vitest-environment jsdom
import { Effect } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  MEMEX_EXTENSION_COMMAND_READY_ELEMENT_ID,
  MEMEX_EXTENSION_COMMAND_READY_EVENT,
  MEMEX_EXTENSION_COMMAND_REQUEST_ELEMENT_PREFIX,
  MEMEX_EXTENSION_COMMAND_REQUEST_EVENT,
  MEMEX_EXTENSION_COMMAND_RESPONSE_ELEMENT_PREFIX,
  MEMEX_EXTENSION_COMMAND_RESPONSE_EVENT,
  MEMEX_EXTENSION_COMMANDS,
  type MemexExtensionCommand,
} from "@app/common/features/web-extension-api/utils/command-bridge-protocol";
import { forceKindleImportSync } from "@/features/kindle-import/ui/start-login-flow";
import { KindleImportBridgeService } from "@/features/kindle-import/services/kindle-import-bridge-service";
import { SubstackImportBridgeService } from "@/features/substack-import/services/substack-import-bridge-service";
import { getImportBridgeDeps } from "@/features/core/live/services/content-script/import-bridge-deps";
import { WebExtensionService } from "./web-extension-service";

const COMMAND: MemexExtensionCommand = {
  type: MEMEX_EXTENSION_COMMANDS.openPageWithSidebar,
  url: "https://example.com/",
};
const BRIDGE_EVENTS: string[] = [
  MEMEX_EXTENSION_COMMAND_READY_EVENT,
  MEMEX_EXTENSION_COMMAND_RESPONSE_EVENT,
];

const listeners = new Set<unknown>();
const pickedUp: { id: string; command: unknown }[] = [];
let stopExtension: () => void = () => undefined;

const requestElements = () =>
  document.querySelectorAll(
    `[id^="${MEMEX_EXTENSION_COMMAND_REQUEST_ELEMENT_PREFIX}"]`,
  );

function announceBridge(): void {
  const element = document.createElement("meta");
  element.id = MEMEX_EXTENSION_COMMAND_READY_ELEMENT_ID;
  document.documentElement.appendChild(element);
  window.dispatchEvent(new Event(MEMEX_EXTENSION_COMMAND_READY_EVENT));
}

/** Takes each request off the page, as the content script does. */
function startExtension(): void {
  const pickUp = () => {
    for (const element of requestElements()) {
      pickedUp.push({
        id: element.id.slice(
          MEMEX_EXTENSION_COMMAND_REQUEST_ELEMENT_PREFIX.length,
        ),
        command: JSON.parse(element.textContent ?? ""),
      });
      element.remove();
    }
  };
  window.addEventListener(MEMEX_EXTENSION_COMMAND_REQUEST_EVENT, pickUp);
  stopExtension = () =>
    window.removeEventListener(MEMEX_EXTENSION_COMMAND_REQUEST_EVENT, pickUp);
}

function reply(id: string, response: object = { status: "success" }): void {
  const element = document.createElement("meta");
  element.id = `${MEMEX_EXTENSION_COMMAND_RESPONSE_ELEMENT_PREFIX}${id}`;
  element.textContent = JSON.stringify(response);
  document.documentElement.appendChild(element);
  window.dispatchEvent(new Event(MEMEX_EXTENSION_COMMAND_RESPONSE_EVENT));
}

function send(signal?: AbortSignal) {
  const outcome = vi.fn();
  const service = new WebExtensionService({
    runtime: undefined,
    windowObject: window,
  });
  void Effect.runPromise(service.sendCommandBridgeMessage(COMMAND), {
    signal,
  }).then(outcome, outcome);
  return outcome;
}

const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  const add = window.addEventListener.bind(window);
  const remove = window.removeEventListener.bind(window);
  vi.spyOn(window, "addEventListener").mockImplementation(
    (type: string, listener: EventListener, options?: unknown) => {
      if (BRIDGE_EVENTS.includes(type)) listeners.add(listener);
      add(type, listener, options as AddEventListenerOptions);
    },
  );
  vi.spyOn(window, "removeEventListener").mockImplementation(
    (type: string, listener: EventListener, options?: unknown) => {
      listeners.delete(listener);
      remove(type, listener, options as EventListenerOptions);
    },
  );
});

afterEach(() => {
  stopExtension();
  document.documentElement
    .querySelectorAll(":scope > meta")
    .forEach((element) => element.remove());
  listeners.clear();
  pickedUp.length = 0;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("sends nothing when the owner closes before the bridge is ready", async () => {
  startExtension();
  const owner = new AbortController();
  const outcome = send(owner.signal);
  await settle();
  owner.abort();
  await settle();

  expect(outcome).toHaveBeenCalledOnce();
  expect(listeners.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);

  announceBridge();
  await settle();
  expect(pickedUp).toEqual([]);
});

it("takes back a request that the extension did not pick up", async () => {
  announceBridge();
  const owner = new AbortController();
  const outcome = send(owner.signal);
  await settle();
  expect(requestElements()).toHaveLength(1);
  owner.abort();
  await settle();

  expect(outcome).toHaveBeenCalledOnce();
  expect(requestElements()).toHaveLength(0);
  expect(listeners.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it("releases the wait for an accepted command and ignores its late reply", async () => {
  announceBridge();
  startExtension();
  const owner = new AbortController();
  const outcome = send(owner.signal);
  await settle();
  expect(pickedUp).toHaveLength(1);
  owner.abort();
  await settle();

  expect(outcome).toHaveBeenCalledOnce();
  expect(listeners.size).toBe(0);

  reply(pickedUp[0].id);
  await settle();
  expect(outcome).toHaveBeenCalledOnce();
  expect(pickedUp.map(({ command }) => command)).toEqual([COMMAND]);
});

it("keeps another command waiting when one owner closes", async () => {
  announceBridge();
  startExtension();
  const owner = new AbortController();
  send(owner.signal);
  const accepted = send();
  await settle();
  owner.abort();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(accepted).not.toHaveBeenCalled();

  reply(pickedUp[1].id);
  await settle();
  expect(accepted).toHaveBeenCalledExactlyOnceWith({ status: "success" });
  expect(listeners.size).toBe(0);
});

it("gives the Kindle import the reply of the extension", async () => {
  announceBridge();
  startExtension();
  const bridgeService = new KindleImportBridgeService(
    getImportBridgeDeps(
      new WebExtensionService({ runtime: undefined, windowObject: window }),
    ),
  );
  const reports = vi.fn();
  const bgModules = {
    errorHandling: { events: { emitDetached: reports } },
  } as never;

  const accepted = forceKindleImportSync({ bgModules, bridgeService });
  await settle();
  reply(pickedUp[0].id);
  await expect(accepted).resolves.toBeUndefined();
  expect(reports).not.toHaveBeenCalled();

  const refused = expect(
    forceKindleImportSync({ bgModules, bridgeService }),
  ).rejects.toThrow("No tab");
  await settle();
  reply(pickedUp[1].id, { status: "error", message: "No tab" });
  await refused;
  expect(reports).toHaveBeenCalledOnce();
  expect(listeners.size).toBe(0);
});

it("gives the Substack import the reply of the extension", async () => {
  announceBridge();
  startExtension();
  const bridgeService = new SubstackImportBridgeService(
    getImportBridgeDeps(
      new WebExtensionService({ runtime: undefined, windowObject: window }),
    ),
  );
  const start = () =>
    Effect.runPromise(
      bridgeService.sendStartImportCommand({
        url: "https://example.substack.com/",
      } as never),
    );

  const accepted = start();
  await settle();
  reply(pickedUp[0].id);
  await expect(accepted).resolves.toBeUndefined();

  const refused = expect(start()).rejects.toThrow("No tab");
  await settle();
  reply(pickedUp[1].id, { status: "error", message: "No tab" });
  await refused;
});
