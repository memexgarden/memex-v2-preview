// @vitest-environment happy-dom
import { Effect } from "effect";
import type { DetachedWindowAPI } from "happy-dom";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MEMEX_RUNTIME_CONFIG_GLOBAL } from "@app/common/features/self-hosting/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { setupSelfHostedPairingContentBridge } from "../utils/extension/pairing-content-bridge";
import { ExtensionPairingPageLogic } from "./extension-pairing-page-logic";

const INSTANCE_ID = "11111111-1111-4111-8111-111111111111";
const NONCE = "a".repeat(64);
const CODE = "c".repeat(40);

/** The page with the real content bridge; the background is the outer side. */
function openPage({ nonce = NONCE } = {}) {
  const { happyDOM } = window as typeof window & {
    happyDOM: DetachedWindowAPI;
  };
  happyDOM.setURL(
    `https://team.example/auth/extension-pairing?nonce=${nonce}&instance=${INSTANCE_ID}`,
  );
  const answerPairing = vi.fn(async (): Promise<unknown> => ({
    status: "success",
  }));
  vi.stubGlobal("chrome", { runtime: { sendMessage: answerPairing } });
  onTestFinished(setupSelfHostedPairingContentBridge());
  const captureError = vi.fn();
  const createCode = vi.fn(() => Effect.succeed({ code: CODE, expiresAt: 1 }));
  const globalLogic = {
    events: new EventEmitter<ExtUIEvent>(),
    state: { user: { id: "account-1" } },
  };
  const messages: string[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "showError") messages.push(event.message);
  });
  const logic = new ExtensionPairingPageLogic({
    auth: { refreshIdToken: async () => ({ accessToken: "token-1" }) },
    extensionPairing: { createCode },
    bgModules: { errorHandling: { events: { emitDetached: captureError } } },
    globalLogic,
  } as never);
  onTestFinished(() => logic.cleanup());
  return {
    logic,
    globalLogic,
    messages,
    answerPairing,
    createCode,
    captureError,
  };
}

beforeEach(() => {
  Reflect.set(globalThis, MEMEX_RUNTIME_CONFIG_GLOBAL, {
    instanceId: INSTANCE_ID,
    publicOrigin: "https://team.example",
    extensionId: "extension",
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(globalThis, MEMEX_RUNTIME_CONFIG_GLOBAL);
});

it("gives the extension the code of the server", async () => {
  const { logic, answerPairing, captureError } = openPage();
  await logic.initialize();
  await logic.connect();

  expect(logic.state).toEqual({ connectState: "success", connectError: null });
  expect(answerPairing).toHaveBeenCalledExactlyOnceWith({
    type: "MEMEX_EXTENSION_PAIRING_READY",
    instanceId: INSTANCE_ID,
    nonce: NONCE,
    code: CODE,
  });
  expect(captureError).not.toHaveBeenCalled();
});

it("refuses an incomplete link without a code", async () => {
  const { logic, createCode } = openPage({ nonce: "short" });
  await logic.initialize();
  await logic.connect();

  expect(logic.state.connectError).toBe(
    "This pairing link is invalid or expired",
  );
  expect(createCode).not.toHaveBeenCalled();
});

it("shows and reports the refusal of the extension", async () => {
  const { logic, answerPairing, captureError, messages } = openPage();
  answerPairing.mockResolvedValue({ status: "error", message: "No request" });
  await logic.initialize();
  await logic.connect();

  expect(logic.state).toEqual({
    connectState: "error",
    connectError: "No request",
  });
  expect(captureError).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ error: new Error("No request") }),
  );
  expect(messages).toEqual([]);
});

it.each([
  {
    reader: "the same account",
    userId: "account-1",
    shown: ["Could not connect the browser extension to this Memex server."],
  },
  { reader: "the next account", userId: "account-2", shown: [] },
])(
  "reports a failure after the page closes, with $shown.length messages for $reader",
  async ({ userId, shown }) => {
    const { logic, globalLogic, messages, answerPairing, captureError } =
      openPage();
    const answer = Promise.withResolvers<unknown>();
    answerPairing.mockReturnValue(answer.promise);
    await logic.initialize();
    const connecting = logic.connect();
    await vi.waitFor(() => expect(answerPairing).toHaveBeenCalledOnce());
    await logic.cleanup();
    globalLogic.state.user.id = userId;
    answer.resolve({ status: "error", message: "No request" });
    await connecting;

    expect(captureError).toHaveBeenCalledTimes(1);
    expect(messages).toEqual(shown);
  },
);

it("stops the wait when no extension answers", async () => {
  vi.useFakeTimers();
  const { logic, answerPairing } = openPage();
  answerPairing.mockReturnValue(new Promise(() => undefined));
  await logic.initialize();
  const connecting = logic.connect();
  await vi.advanceTimersByTimeAsync(10_000);
  await connecting;

  expect(logic.state.connectError).toBe(
    "The Memex extension did not respond. Check that it is installed and enabled.",
  );
});
