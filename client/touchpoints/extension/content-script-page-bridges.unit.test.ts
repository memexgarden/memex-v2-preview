// @vitest-environment happy-dom
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { reportableFailure } from "@app/common/features/error-handling/utils/failure-report";
import { MEMEX_EXTENSION_COMMAND_ORIGIN_CHECK_MESSAGE } from "@app/common/features/web-extension-api/utils/command-bridge-protocol";
import { installFakeChromeRuntime } from "@/features/web-extension-rpc/utils/test-fixtures/chrome-ports";
import { WebExtensionRpcTransport } from "@/features/web-extension-rpc/utils/transports/web-extension";
import { createRpcServer } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import {
  MEMEX_EXTENSION_PAIRING_MESSAGE,
  MEMEX_EXTENSION_PAIRING_REQUEST_ELEMENT_PREFIX,
  MEMEX_EXTENSION_PAIRING_REQUEST_EVENT,
  MEMEX_EXTENSION_PAIRING_RESPONSE_ELEMENT_PREFIX,
} from "@app/common/features/self-hosting/utils/pairing-protocol";
import { mountMemexPageBridges } from "./content-script-page-bridges";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function dispatchUninstallRequest() {
  const channel = new MessageChannel();
  window.dispatchEvent(
    new MessageEvent("message", {
      source: window,
      data: {
        type: "MEMEX_EXTENSION_UNINSTALL_SELF_REQUEST",
        requestId: crypto.randomUUID(),
      },
      ports: [channel.port2],
    }),
  );
  channel.port1.close();
}

function setup(options?: {
  connect?: typeof chrome.runtime.connect;
  sendMessage?: (
    message: unknown,
    deliver: (payload: unknown) => void,
  ) => Promise<unknown>;
}) {
  vi.useFakeTimers();
  const consoleError = vi
    .spyOn(console, "error")
    .mockImplementation(() => undefined);
  const { runtime, connections } = installFakeChromeRuntime();
  const deliver = (message: unknown) => {
    runtime.onMessage.emit(JSON.parse(JSON.stringify(message)), {}, () => {});
  };
  const sendMessage = vi.fn(async (message: unknown) => {
    if (options?.sendMessage) {
      return options.sendMessage(message, deliver);
    }
    deliver(message);
    return { isConfiguredInstance: false };
  });
  vi.stubGlobal("chrome", {
    runtime: {
      ...runtime,
      connect: options?.connect ?? runtime.connect,
      sendMessage,
    },
  });
  const serverReport = vi.fn();
  const capture = vi.fn();
  const server = new WebExtensionRpcTransport({ onError: serverReport });
  server.on("errorHandling", "event", capture);
  const events = new EventEmitter<unknown>();
  const pending = Promise.withResolvers<void>();
  const remoteInterface = { events, uninstallSelf: () => pending.promise };
  createRpcServer(server, { settings: { events, remoteInterface } });
  const logger = new MemoryLoggerService();
  const cleanup = mountMemexPageBridges(logger);
  return {
    connections,
    serverReport,
    capture,
    pending,
    cleanup,
    consoleError,
    sendMessage,
    logger,
  };
}

it("gives the sign-in of the pairing page to the extension until the page disconnects", async () => {
  vi.stubGlobal("location", {
    ...window.location,
    pathname: "/auth/extension-pairing",
  });
  const message = {
    type: MEMEX_EXTENSION_PAIRING_MESSAGE,
    instanceId: "11111111-1111-4111-8111-111111111111",
    nonce: "a".repeat(64),
    code: "c".repeat(40),
  };
  const { sendMessage, cleanup } = setup({
    sendMessage: async (request) =>
      typeof request === "object" &&
      request !== null &&
      "type" in request &&
      request.type === MEMEX_EXTENSION_PAIRING_MESSAGE
        ? { status: "success" }
        : { isConfiguredInstance: false },
  });
  onTestFinished(cleanup);
  const requestId = crypto.randomUUID();
  const connect = () => {
    const request = document.createElement("meta");
    request.id = MEMEX_EXTENSION_PAIRING_REQUEST_ELEMENT_PREFIX + requestId;
    request.textContent = JSON.stringify(message);
    document.documentElement.append(request);
    window.dispatchEvent(new Event(MEMEX_EXTENSION_PAIRING_REQUEST_EVENT));
    return request;
  };
  connect();
  await vi.advanceTimersByTimeAsync(0);
  expect(sendMessage).toHaveBeenCalledWith(message);
  expect(
    document.getElementById(
      MEMEX_EXTENSION_PAIRING_RESPONSE_ELEMENT_PREFIX + requestId,
    )?.textContent,
  ).toBe('{"status":"success"}');

  cleanup();
  sendMessage.mockClear();
  connect().remove();
  expect(sendMessage).not.toHaveBeenCalled();
});

it("reports an uninstall failure once through the background event channel", async () => {
  const { connections, serverReport, capture, pending, cleanup, consoleError } =
    setup();
  try {
    dispatchUninstallRequest();
    await vi.advanceTimersByTimeAsync(0);
    expect(connections).toHaveLength(1);
    const error = Object.assign(
      new Error("Uninstall failed", { cause: new Error("private") }),
      {
        errorCode: "forbidden",
        reported: true,
      },
    );
    pending.reject(error);
    await vi.advanceTimersByTimeAsync(0);
    expect(serverReport).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalledExactlyOnceWith(
      "Memex extension self-uninstall request failed:",
      expect.objectContaining({ message: error.message }),
    );
    expect(capture).toHaveBeenCalledExactlyOnceWith({
      type: "captureError",
      error: {
        name: error.name,
        message: error.message,
        errorCode: "forbidden",
      },
      options: {
        context: "cs-page-bridge-rpc-failure:settings.uninstallSelf",
        errorClass: "red",
      },
    });
    const [captured] = capture.mock.calls[0];
    expect(captured.error).not.toHaveProperty("cause");
    expect(captured.error).not.toHaveProperty("reported");
    expect(connections).toHaveLength(1);
  } finally {
    cleanup();
  }
});

it("preserves local deadline classification when a page bridge RPC times out", async () => {
  const { connections, serverReport, capture, pending, cleanup } = setup();
  try {
    dispatchUninstallRequest();
    await vi.advanceTimersByTimeAsync(30000);
    expect(capture).toHaveBeenCalledExactlyOnceWith({
      type: "captureError",
      error: {
        name: "Error",
        message: "RPC call timeout: settings.uninstallSelf (30000ms)",
        code: "ETIMEDOUT",
      },
      options: {
        context: "cs-page-bridge-rpc-failure:settings.uninstallSelf",
        errorClass: "red",
      },
    });
    const [captured] = capture.mock.calls[0];
    expect(reportableFailure(captured.error, captured.options.context)).toEqual(
      expect.objectContaining({ kind: "timeout" }),
    );
    pending.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(serverReport).not.toHaveBeenCalled();
    expect(connections[0].isClosed()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    cleanup();
  }
});

it("avoids recursive capture sends when reporting fails and skips dead runtime channels", async () => {
  const failingReport = setup({
    sendMessage: async (message) => {
      if (
        typeof message === "object" &&
        message !== null &&
        "type" in message &&
        message.type === "RPC_EVENT"
      ) {
        throw new Error("Report delivery failed");
      }
      return { isConfiguredInstance: false };
    },
  });
  try {
    dispatchUninstallRequest();
    await vi.advanceTimersByTimeAsync(0);
    failingReport.pending.reject(new Error("Uninstall failed"));
    await vi.advanceTimersByTimeAsync(0);
    const rpcEvents = failingReport.sendMessage.mock.calls.filter(
      ([message]) =>
        typeof message === "object" &&
        message !== null &&
        "type" in message &&
        message.type === "RPC_EVENT",
    );
    expect(rpcEvents).toHaveLength(1);
    expect(failingReport.serverReport).not.toHaveBeenCalled();
  } finally {
    failingReport.cleanup();
  }

  const deadChannel = setup({
    connect: () => {
      throw new Error("Extension context invalidated");
    },
  });
  try {
    dispatchUninstallRequest();
    await vi.advanceTimersByTimeAsync(0);
    expect(deadChannel.capture).not.toHaveBeenCalled();
    expect(
      deadChannel.logger.entries.filter((entry) => entry.level === "error"),
    ).toHaveLength(1);
  } finally {
    deadChannel.cleanup();
  }

  const remoteChannelMessage = setup();
  try {
    dispatchUninstallRequest();
    await vi.advanceTimersByTimeAsync(0);
    remoteChannelMessage.pending.reject(
      new Error("Could not establish connection"),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(remoteChannelMessage.capture).toHaveBeenCalledExactlyOnceWith({
      type: "captureError",
      error: {
        name: "Error",
        message: "Could not establish connection",
      },
      options: {
        context: "cs-page-bridge-rpc-failure:settings.uninstallSelf",
        errorClass: "red",
      },
    });
    expect(remoteChannelMessage.serverReport).not.toHaveBeenCalled();
  } finally {
    remoteChannelMessage.cleanup();
  }
});

it("keeps page teardown quiet and lets a dispatched uninstall finish", async () => {
  const { connections, serverReport, capture, pending, cleanup, consoleError } =
    setup();
  dispatchUninstallRequest();
  await vi.advanceTimersByTimeAsync(0);
  expect(connections).toHaveLength(1);
  cleanup();
  pending.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(connections[0].isClosed()).toBe(true);
  expect(serverReport).not.toHaveBeenCalled();
  expect(consoleError).toHaveBeenCalledExactlyOnceWith(
    "Memex extension self-uninstall request failed:",
    expect.objectContaining({ name: "AbortError" }),
  );
  expect(capture).not.toHaveBeenCalled();
});

it("captures a late uninstall failure on the background side without a stale page bridge report", async () => {
  const { connections, serverReport, capture, pending, cleanup } = setup();
  dispatchUninstallRequest();
  await vi.advanceTimersByTimeAsync(0);
  expect(connections).toHaveLength(1);
  cleanup();
  const lateFailure = new Error("Uninstall failed after disconnect");
  pending.reject(lateFailure);
  await vi.advanceTimersByTimeAsync(0);
  expect(capture).not.toHaveBeenCalled();
  expect(serverReport).toHaveBeenCalledExactlyOnceWith(lateFailure, {
    moduleName: "settings",
    methodName: "uninstallSelf",
  });
});

it("serializes active command bridge errors and ignores stale origin-check failures after teardown", async () => {
  const activeOriginCheck = Promise.withResolvers<unknown>();
  const active = setup({
    sendMessage: async (message, deliver) => {
      if (
        typeof message === "object" &&
        message !== null &&
        "type" in message &&
        message.type === MEMEX_EXTENSION_COMMAND_ORIGIN_CHECK_MESSAGE
      ) {
        return activeOriginCheck.promise;
      }
      deliver(message);
      return undefined;
    },
  });
  try {
    activeOriginCheck.reject(new Error("Origin check failed"));
    await vi.advanceTimersByTimeAsync(0);
    expect(active.capture).toHaveBeenCalledExactlyOnceWith({
      type: "captureError",
      error: { name: "Error", message: "Origin check failed" },
      options: {
        context: "cs-command-bridge-origin-check",
        errorClass: "yellow",
      },
    });
  } finally {
    active.cleanup();
  }

  const staleOriginCheck = Promise.withResolvers<unknown>();
  const stale = setup({
    sendMessage: async (message, deliver) => {
      if (
        typeof message === "object" &&
        message !== null &&
        "type" in message &&
        message.type === MEMEX_EXTENSION_COMMAND_ORIGIN_CHECK_MESSAGE
      ) {
        return staleOriginCheck.promise;
      }
      deliver(message);
      return undefined;
    },
  });
  stale.cleanup();
  staleOriginCheck.reject(new Error("Late origin check failed"));
  await vi.advanceTimersByTimeAsync(0);
  expect(stale.capture).not.toHaveBeenCalled();
});
