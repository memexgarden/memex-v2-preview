/** The server settings page closes while the background changes the servers. */
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import {
  LAB_ID,
  LAB_ORIGIN,
  TEAM_ID,
  TEAM_ORIGIN,
  createBackendProfileRuntime,
  disposeBackendProfileRuntime,
  endExtensionLocks,
} from "../utils/extension/test-backend-profile-runtime";
import { BackendProfilesPageLogic } from "./backend-profiles-page-logic";

let runtime: ReturnType<typeof createBackendProfileRuntime>;

beforeEach(async () => {
  runtime = createBackendProfileRuntime();
  runtime.startBackground();
  runtime.addServer(TEAM_ORIGIN, TEAM_ID);
  await runtime.command({ action: "add", origin: TEAM_ORIGIN });
});

afterEach(async () => {
  await endExtensionLocks();
  disposeBackendProfileRuntime();
});

/** The settings page on the real background of the extension. */
async function openPage() {
  const { browser } = runtime;
  Reflect.set(chrome.runtime, "sendMessage", (message: unknown) =>
    browser.send(message, browser.extensionPage),
  );
  const captureError = vi.fn();
  const events = new EventEmitter<ExtUIEvent>();
  const messages: string[] = [];
  events.listen((event) => {
    if (event.type === "showError") messages.push(event.message);
  });
  const logic = new BackendProfilesPageLogic({
    bgModules: { errorHandling: { events: { emitDetached: captureError } } },
    globalLogic: { events },
  } as never);
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  await vi.waitFor(() => expect(logic.state.refreshState).toBe("success"));
  return { logic, messages, captureError };
}

const changes = [
  {
    label: "an added server",
    message: "Could not add the Memex server: Disk full",
    start: (logic: BackendProfilesPageLogic) => {
      runtime.addServer(LAB_ORIGIN, LAB_ID);
      logic.setOrigin(LAB_ORIGIN);
      return logic.addServer();
    },
  },
  {
    label: "a server switch",
    message: "Could not switch the Memex server: Disk full",
    start: (logic: BackendProfilesPageLogic) =>
      logic.runCommand(TEAM_ID, { action: "switch", profileId: TEAM_ID }),
  },
  {
    label: "a server removal",
    message: "Could not remove the Memex server: Disk full",
    start: (logic: BackendProfilesPageLogic) =>
      logic.runCommand(TEAM_ID, { action: "remove", profileId: TEAM_ID }),
  },
  {
    label: "a pairing start",
    message: "Could not open the sign-in page of the Memex server: Disk full",
    start: (logic: BackendProfilesPageLogic) =>
      logic.runCommand(TEAM_ID, {
        action: "begin-pairing",
        profileId: TEAM_ID,
      }),
  },
];

/** The test fails the write itself, so that the page closes before the failure. */
function failNextWrite() {
  const started = Promise.withResolvers<void>();
  const failed = Promise.withResolvers<void>();
  vi.spyOn(chrome.storage.local, "set").mockImplementationOnce(async () => {
    started.resolve();
    await failed.promise;
    throw new Error("Disk full");
  });
  return { started: started.promise, fail: failed.resolve };
}

it.each(changes)(
  "tells the user about $label that fails after the page closes",
  async ({ start, message }) => {
    const { logic, messages, captureError } = await openPage();
    const write = failNextWrite();
    const changing = start(logic);
    await write.started;

    await logic.cleanup();
    write.fail();
    await changing;

    expect(messages).toEqual([message]);
    expect(captureError).not.toHaveBeenCalled();
    expect(runtime.captureError).toHaveBeenCalledExactlyOnceWith(
      new Error("Disk full"),
      { context: "self-hosting:change-servers", errorClass: "yellow" },
    );
  },
);

it.each(changes)(
  "shows $label that fails only in the open page",
  async (change) => {
    const { logic, messages, captureError } = await openPage();
    const write = failNextWrite();
    const changing = change.start(logic);
    await write.started;
    write.fail();
    await changing;

    expect(logic.state.error).toBe("Disk full");
    expect(messages).toEqual([]);
    expect(captureError).not.toHaveBeenCalled();
    expect(runtime.captureError).toHaveBeenCalledOnce();
  },
);

it("reports a change that the background does not answer", async () => {
  const { logic, captureError } = await openPage();
  Reflect.set(chrome.runtime, "sendMessage", async () => undefined);
  await logic.runCommand(TEAM_ID, { action: "switch", profileId: TEAM_ID });

  expect(logic.state.error).toBe("The extension did not respond");
  const reports = captureError.mock.calls.filter(
    ([{ options }]) => options.context === "self-hosting:change-servers",
  );
  expect(reports).toHaveLength(1);
  expect(runtime.captureError).not.toHaveBeenCalled();
});

it.each([
  ["not an address", "Enter a valid address, for example memex.example.com."],
  [
    "http://team.example",
    "The address of a Memex server must start with https://.",
  ],
])("asks for another address than %s", async (origin, message) => {
  const { logic } = await openPage();
  logic.setOrigin(origin);
  await logic.addServer();

  expect(logic.state.error).toBe(message);
});
